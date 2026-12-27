import type {
  AuctionState,
  CardEffect,
  CardPaymentQueueItem,
  ColorGroupId,
  Deed,
  DebtReason,
  DebtState,
  DeckId,
  DiceRoll,
  GameCommand,
  GameEvent,
  GameState,
  MoneyParty,
  MoneyReason,
  MoveReason,
  PlayerId,
  PlayerState,
  PropertyState,
  ResumeContext,
  Theme,
  ThemeSpace,
  TradeBundle,
  TradeOffer,
} from '@monopoly/protocol';
import {
  activePlayer,
  cloneBundle,
  cloneEffect,
  cloneJson,
  emit,
  EngineError,
  findPlayer,
  isRecord,
  requirePlayer,
} from './internal';
import type { EventInput } from './internal';
import { nextDie } from './rng';
import { computeStandings, netWorth } from './view';
import type { CommandResult } from './types';

const SALARY = 200;
const DOUBLE_GO_SALARY = 400;
const JAIL_FINE = 50;
const BASE_HOUSES = 32;
const BASE_HOTELS = 12;

/* -------------------------------------------------------------------------- */
/*                                  Dadi / PRNG                               */
/* -------------------------------------------------------------------------- */

function rollTwoDice(state: GameState, events: GameEvent[], playerId: PlayerId, inJail: boolean): DiceRoll {
  const first = nextDie(state.rngState);
  state.rngState = first.state;
  const second = nextDie(state.rngState);
  state.rngState = second.state;
  const dice: [number, number] = [first.die, second.die];
  const total = first.die + second.die;
  const doubles = first.die === second.die;
  state.lastRoll = { dice: [dice[0], dice[1]], total, doubles };
  emit(state, events, { type: 'DiceRolled', playerId, dice: [dice[0], dice[1]], total, doubles, inJail });
  return { dice, total, doubles };
}

/** Tiro di 2 dadi per la carta "vai alla società più vicina": non altera lastRoll. */
function rollCardDice(state: GameState, events: GameEvent[], playerId: PlayerId): DiceRoll {
  const first = nextDie(state.rngState);
  state.rngState = first.state;
  const second = nextDie(state.rngState);
  state.rngState = second.state;
  const dice: [number, number] = [first.die, second.die];
  const total = first.die + second.die;
  emit(state, events, { type: 'CardDiceRolled', playerId, dice: [dice[0], dice[1]], total });
  return { dice, total, doubles: first.die === second.die };
}

/* -------------------------------------------------------------------------- */
/*                              Denaro e debiti                               */
/* -------------------------------------------------------------------------- */

function moneyReasonFromDebt(reason: DebtReason): MoneyReason {
  switch (reason) {
    case 'rent':
      return 'rent';
    case 'tax':
      return 'tax';
    case 'repairs':
      return 'repairs';
    case 'card':
      return 'card';
    case 'jailFine':
      return 'jailFine';
    default:
      return 'debt';
  }
}

function emitMoney(
  state: GameState,
  events: GameEvent[],
  from: MoneyParty,
  to: MoneyParty,
  amount: number,
  reason: MoneyReason,
  spaceIndex?: number,
): void {
  emit(
    state,
    events,
    spaceIndex === undefined
      ? { type: 'MoneyTransferred', from, to, amount, reason }
      : { type: 'MoneyTransferred', from, to, amount, reason, spaceIndex },
  );
}

function createDebt(
  state: GameState,
  events: GameEvent[],
  debtorId: PlayerId,
  creditorId: PlayerId | 'bank',
  amount: number,
  reason: DebtReason,
  toPot: boolean,
): void {
  const debt: DebtState =
    creditorId === 'bank'
      ? { debtorId, creditorId, amount, reason, toPot: Boolean(toPot) }
      : { debtorId, creditorId, amount, reason };
  state.debt = debt;
  state.resume = null;
  state.phase = 'pending_debt';
  emit(state, events, { type: 'DebtStarted', debtorId, creditorId, amount, reason });
}

/**
 * Riscuote un pagamento: se il debitore ha abbastanza contanti lo trasferisce subito
 * (MoneyTransferred), altrimenti crea un debito (DebtStarted, fase pending_debt).
 */
function chargePayment(
  state: GameState,
  events: GameEvent[],
  payer: PlayerState,
  creditorId: PlayerId | 'bank',
  amount: number,
  moneyReason: MoneyReason,
  debtReason: DebtReason,
  toPot: boolean,
  spaceIndex?: number,
): void {
  if (amount <= 0) return;
  if (payer.cash >= amount) {
    payer.cash -= amount;
    if (creditorId === 'bank') {
      if (toPot) state.pot += amount;
      emitMoney(state, events, payer.id, toPot ? 'pot' : 'bank', amount, moneyReason, spaceIndex);
    } else {
      const creditor = requirePlayer(state, creditorId);
      creditor.cash += amount;
      emitMoney(state, events, payer.id, creditorId, amount, moneyReason, spaceIndex);
    }
  } else {
    createDebt(state, events, payer.id, creditorId, amount, debtReason, toPot);
  }
}

/* -------------------------------------------------------------------------- */
/*                             Utilità di dominio                             */
/* -------------------------------------------------------------------------- */

function nextNonBankrupt(state: GameState, fromPlayerId: PlayerId): PlayerState {
  const n = state.players.length;
  let start = state.players.findIndex((p) => p.id === fromPlayerId);
  if (start < 0) start = 0;
  for (let k = 1; k <= n; k++) {
    const candidate = state.players[(start + k) % n];
    if (!candidate.bankrupt) return candidate;
  }
  throw new EngineError('INVALID_COMMAND', 'Nessun giocatore non fallito disponibile');
}

function ownsFullGroup(state: GameState, theme: Theme, group: ColorGroupId, ownerId: PlayerId): boolean {
  let found = false;
  for (const space of theme.spaces) {
    if (space.type === 'street' && space.group === group) {
      found = true;
      const prop = state.properties[space.index];
      if (!prop || prop.owner !== ownerId) return false;
    }
  }
  return found;
}

function countOwnedOfType(state: GameState, theme: Theme, ownerId: PlayerId, type: 'station' | 'utility'): number {
  let count = 0;
  for (const space of theme.spaces) {
    if (space.type !== type) continue;
    const prop = state.properties[space.index];
    if (prop && prop.owner === ownerId) count += 1;
  }
  return count;
}

function jailFreeCandidates(theme: Theme, deck: DeckId): string[] {
  const cards = theme.cards[deck] ?? [];
  return cards.filter((c) => c.effect.type === 'jailFree').map((c) => c.id);
}

/** Sceglie una carta jailFree del mazzo non già presente nel mazzo corrente. */
function pickJailFreeCardId(state: GameState, theme: Theme, deck: DeckId): string | null {
  const candidates = jailFreeCandidates(theme, deck);
  if (candidates.length === 0) return null;
  const inDeck = new Set(state.decks[deck] ?? []);
  return candidates.find((id) => !inDeck.has(id)) ?? candidates[0];
}

function returnJailFreeCard(state: GameState, theme: Theme, deck: DeckId): void {
  const cardId = pickJailFreeCardId(state, theme, deck);
  if (!cardId) return;
  if (!state.decks[deck]) state.decks[deck] = [];
  if (!state.decks[deck].includes(cardId)) state.decks[deck].push(cardId);
}

function returnJailFreeCards(state: GameState, theme: Theme, deck: DeckId, count: number): void {
  for (let i = 0; i < count; i++) returnJailFreeCard(state, theme, deck);
}

function jailPlayer(state: GameState, events: GameEvent[], player: PlayerState, reason: 'goto' | 'card' | 'doubles'): void {
  emit(state, events, { type: 'Jailed', playerId: player.id, reason });
  player.position = 10;
  player.inJail = true;
  player.jailTurns = 0;
  state.doublesCount = 0;
  state.rollAgain = false;
}

/* -------------------------------------------------------------------------- */
/*                             Movimento e atterraggio                        */
/* -------------------------------------------------------------------------- */

function computeSalary(state: GameState, to: number, passedGo: boolean): number {
  if (!passedGo) return 0;
  if (to === 0 && state.options.doubleGoSalary) return DOUBLE_GO_SALARY;
  return SALARY;
}

function moveForward(
  state: GameState,
  events: GameEvent[],
  player: PlayerState,
  steps: number,
  reason: MoveReason,
  collectGo: boolean,
): void {
  const from = player.position;
  const path: number[] = [];
  for (let i = 1; i <= steps; i++) path.push((from + i) % 40);
  const to = (from + steps) % 40;
  const passedGo = from + steps >= 40;
  const salary = collectGo ? computeSalary(state, to, passedGo) : 0;
  if (salary > 0) player.cash += salary;
  player.position = to;
  emit(state, events, {
    type: 'TokenMoved',
    playerId: player.id,
    from,
    to,
    path,
    passedGo,
    salary,
    reason,
  });
}

function moveBackward(
  state: GameState,
  events: GameEvent[],
  player: PlayerState,
  steps: number,
  reason: MoveReason,
): void {
  const from = player.position;
  const path: number[] = [];
  for (let i = 1; i <= steps; i++) path.push((((from - i) % 40) + 40) % 40);
  const to = (((from - steps) % 40) + 40) % 40;
  player.position = to;
  emit(state, events, {
    type: 'TokenMoved',
    playerId: player.id,
    from,
    to,
    path,
    passedGo: false,
    salary: 0,
    reason,
  });
}

function finalize(state: GameState): void {
  if (state.phase === 'game_over') return;
  if (state.pendingPurchase || state.auction || state.pendingCard || state.debt) return;
  const player = activePlayer(state);
  if (state.lastRoll?.doubles && state.doublesCount > 0 && !player.inJail && !player.bankrupt) {
    state.phase = 'awaiting_roll';
    state.rollAgain = true;
  } else {
    state.phase = 'awaiting_end_turn';
    state.rollAgain = false;
  }
}

interface LandContext {
  nearest?: { kind: 'station' | 'utility'; rentMultiplier: number };
}

function emitRent(
  state: GameState,
  events: GameEvent[],
  data: {
    payerId: PlayerId;
    ownerId: PlayerId;
    spaceIndex: number;
    amount: number;
    fullGroup: boolean;
    diceTotal?: number;
    multiplier?: number;
  },
): void {
  const stats = state.stats;
  if (stats) {
    stats.rent[data.spaceIndex] = (stats.rent[data.spaceIndex] ?? 0) + data.amount;
    if (data.amount > (stats.topRent?.amount ?? 0)) {
      const { spaceIndex, payerId, ownerId, amount } = data;
      stats.topRent = { spaceIndex, payerId, ownerId, amount };
    }
  }
  const base = {
    type: 'RentCharged' as const,
    payerId: data.payerId,
    ownerId: data.ownerId,
    spaceIndex: data.spaceIndex,
    amount: data.amount,
    fullGroup: data.fullGroup,
  };
  emit(state, events, {
    ...base,
    ...(data.diceTotal !== undefined ? { diceTotal: data.diceTotal } : {}),
    ...(data.multiplier !== undefined ? { multiplier: data.multiplier } : {}),
  });
}

function drawCard(
  state: GameState,
  events: GameEvent[],
  theme: Theme,
  playerId: PlayerId,
  deck: DeckId,
): boolean {
  const ids = state.decks[deck];
  if (!Array.isArray(ids) || ids.length === 0) return false;
  const cardId = ids.shift() as string;
  const card = (theme.cards[deck] ?? []).find((c) => c.id === cardId);
  if (!card) throw new EngineError('CARD_NOT_FOUND', `Carta '${cardId}' non trovata nel mazzo '${deck}'`);
  const effect = cloneEffect(card.effect);
  emit(state, events, { type: 'CardDrawn', playerId, deck });
  emit(state, events, {
    type: 'CardRevealed',
    playerId,
    deck,
    cardId: card.id,
    text: card.text,
    effect: cloneEffect(effect),
  });
  state.pendingCard = { playerId, deck, cardId: card.id, text: card.text, effect };
  state.phase = 'pending_card';
  return true;
}

function landOn(state: GameState, events: GameEvent[], theme: Theme, player: PlayerState, ctx?: LandContext): void {
  const pos = player.position;
  const space = theme.spaces[pos];
  if (!space) return;
  switch (space.type) {
    case 'street':
    case 'station':
    case 'utility': {
      const prop = state.properties[pos];
      const deed = space.deed;
      if (!prop || !deed) return;
      if (prop.owner === null) {
        state.pendingPurchase = { spaceIndex: pos, playerId: player.id, price: deed.price };
        state.phase = 'pending_purchase';
        emit(state, events, { type: 'PropertyOffered', playerId: player.id, spaceIndex: pos, price: deed.price });
        return;
      }
      if (prop.owner === player.id) return;
      if (prop.mortgaged) return;
      const owner = requirePlayer(state, prop.owner);

      if (deed.kind === 'street') {
        const level = prop.houses;
        const group = space.group as ColorGroupId;
        const fullGroup = ownsFullGroup(state, theme, group, owner.id);
        let amount: number;
        if (level > 0) amount = deed.rent[Math.min(level, 5)];
        else amount = fullGroup ? deed.rent[0] * 2 : deed.rent[0];
        emitRent(state, events, {
          payerId: player.id,
          ownerId: owner.id,
          spaceIndex: pos,
          amount,
          fullGroup,
        });
        chargePayment(state, events, player, owner.id, amount, 'rent', 'rent', false, pos);
        return;
      }

      if (deed.kind === 'station') {
        const count = Math.max(1, Math.min(4, countOwnedOfType(state, theme, owner.id, 'station')));
        let amount = deed.rent[count - 1];
        let multiplier: number | undefined;
        if (ctx?.nearest) {
          multiplier = ctx.nearest.rentMultiplier;
          amount = amount * multiplier;
        }
        emitRent(state, events, {
          payerId: player.id,
          ownerId: owner.id,
          spaceIndex: pos,
          amount,
          fullGroup: false,
          ...(multiplier !== undefined ? { multiplier } : {}),
        });
        chargePayment(state, events, player, owner.id, amount, 'rent', 'rent', false, pos);
        return;
      }

      // utility
      let diceTotal: number;
      let multiplier: number;
      if (ctx?.nearest) {
        const dice = rollCardDice(state, events, player.id);
        diceTotal = dice.total;
        multiplier = ctx.nearest.rentMultiplier;
      } else {
        const count = Math.max(1, Math.min(2, countOwnedOfType(state, theme, owner.id, 'utility')));
        multiplier = deed.multipliers[count - 1];
        diceTotal = state.lastRoll ? state.lastRoll.total : 0;
      }
      const amount = diceTotal * multiplier;
      emitRent(state, events, {
        payerId: player.id,
        ownerId: owner.id,
        spaceIndex: pos,
        amount,
        fullGroup: false,
        diceTotal,
        multiplier,
      });
      chargePayment(state, events, player, owner.id, amount, 'rent', 'rent', false, pos);
      return;
    }
    case 'tax': {
      const amount = space.taxAmount ?? 0;
      chargePayment(state, events, player, 'bank', amount, 'tax', 'tax', state.options.freeParkingJackpot, pos);
      return;
    }
    case 'chance':
    case 'community': {
      const deck: DeckId = space.deck ?? (space.type === 'chance' ? 'chance' : 'community');
      drawCard(state, events, theme, player.id, deck);
      return;
    }
    case 'gotojail': {
      jailPlayer(state, events, player, 'goto');
      state.phase = 'awaiting_end_turn';
      state.rollAgain = false;
      return;
    }
    case 'free': {
      if (state.options.freeParkingJackpot && state.pot > 0) {
        const amount = state.pot;
        state.pot = 0;
        player.cash += amount;
        emitMoney(state, events, 'pot', player.id, amount, 'pot');
      }
      return;
    }
    case 'go':
    case 'jail':
    default:
      return;
  }
}

/* -------------------------------------------------------------------------- */
/*                                    Carte                                   */
/* -------------------------------------------------------------------------- */

function findNearest(theme: Theme, from: number, kind: 'station' | 'utility'): { index: number; distance: number } | null {
  for (let d = 1; d <= 40; d++) {
    const idx = (from + d) % 40;
    if (theme.spaces[idx]?.type === kind) return { index: idx, distance: d };
  }
  return null;
}

function applyCardEffect(
  state: GameState,
  events: GameEvent[],
  theme: Theme,
  player: PlayerState,
  effect: CardEffect,
): void {
  switch (effect.type) {
    case 'advance': {
      const from = player.position;
      const to = effect.to;
      const steps = to > from ? to - from : 40 - from + to;
      moveForward(state, events, player, steps, 'card', effect.collectGo !== false);
      landOn(state, events, theme, player);
      return;
    }
    case 'advanceNearest': {
      const target = findNearest(theme, player.position, effect.kind);
      if (!target) return;
      moveForward(state, events, player, target.distance, 'card', true);
      landOn(state, events, theme, player, {
        nearest: { kind: effect.kind, rentMultiplier: effect.rentMultiplier },
      });
      return;
    }
    case 'goBack': {
      moveBackward(state, events, player, effect.steps, 'goBack');
      landOn(state, events, theme, player);
      return;
    }
    case 'goToJail': {
      jailPlayer(state, events, player, 'card');
      return;
    }
    case 'collect': {
      if (effect.amount > 0) {
        player.cash += effect.amount;
        emitMoney(state, events, 'bank', player.id, effect.amount, 'card');
      }
      return;
    }
    case 'pay': {
      if (effect.amount <= 0) return;
      const toPot = state.options.freeParkingJackpot;
      if (player.cash >= effect.amount) {
        player.cash -= effect.amount;
        if (toPot) state.pot += effect.amount;
        emitMoney(state, events, player.id, toPot ? 'pot' : 'bank', effect.amount, 'card');
      } else {
        createDebt(state, events, player.id, 'bank', effect.amount, 'card', toPot);
      }
      return;
    }
    case 'collectEach': {
      const amount = effect.amount;
      if (amount <= 0) return;
      const queue: CardPaymentQueueItem[] = [];
      for (const other of state.players) {
        if (other.id === player.id || other.bankrupt) continue;
        if (other.cash >= amount) {
          other.cash -= amount;
          player.cash += amount;
          emitMoney(state, events, other.id, player.id, amount, 'card');
        } else {
          queue.push({ debtorId: other.id, creditorId: player.id, amount });
        }
      }
      if (queue.length > 0) {
        const first = queue.shift() as CardPaymentQueueItem;
        state.debtQueue = queue;
        state.resume = null;
        state.debt = { debtorId: first.debtorId, creditorId: first.creditorId, amount: first.amount, reason: 'card' };
        state.phase = 'pending_debt';
        emit(state, events, {
          type: 'DebtStarted',
          debtorId: first.debtorId,
          creditorId: first.creditorId,
          amount: first.amount,
          reason: 'card',
        });
      }
      return;
    }
    case 'payEach': {
      const amount = effect.amount;
      if (amount <= 0) return;
      const recipients = state.players.filter((p) => p.id !== player.id && !p.bankrupt).map((p) => p.id);
      const total = amount * recipients.length;
      if (total <= 0) return;
      if (player.cash >= total) {
        for (const recipientId of recipients) {
          const recipient = requirePlayer(state, recipientId);
          player.cash -= amount;
          recipient.cash += amount;
          emitMoney(state, events, player.id, recipientId, amount, 'card');
        }
      } else {
        createDebt(state, events, player.id, 'bank', total, 'card', false);
        const resume: ResumeContext = { type: 'payEach', recipients, amount };
        state.resume = resume;
      }
      return;
    }
    case 'repairs': {
      let houses = 0;
      let hotels = 0;
      for (const space of theme.spaces) {
        if (space.type !== 'street') continue;
        const prop = state.properties[space.index];
        if (!prop || prop.owner !== player.id) continue;
        if (prop.houses === 5) hotels += 1;
        else if (prop.houses >= 1) houses += prop.houses;
      }
      const amount = houses * effect.perHouse + hotels * effect.perHotel;
      emit(state, events, { type: 'RepairsAssessed', playerId: player.id, houses, hotels, amount });
      if (amount > 0) {
        const toPot = state.options.freeParkingJackpot;
        if (player.cash >= amount) {
          player.cash -= amount;
          if (toPot) state.pot += amount;
          emitMoney(state, events, player.id, toPot ? 'pot' : 'bank', amount, 'repairs');
        } else {
          createDebt(state, events, player.id, 'bank', amount, 'repairs', toPot);
        }
      }
      return;
    }
    case 'jailFree':
      return;
  }
}

function handleResolveCard(state: GameState, events: GameEvent[], theme: Theme, playerId: PlayerId): void {
  if (state.phase !== 'pending_card' || !state.pendingCard) {
    throw new EngineError('NO_PENDING_CARD', 'Nessuna carta da risolvere');
  }
  const pc = state.pendingCard;
  if (pc.playerId !== playerId) {
    throw new EngineError('NOT_YOUR_TURN', 'Solo chi ha pescato la carta può risolverla');
  }
  const player = requirePlayer(state, playerId);
  const deck = pc.deck;
  const cardId = pc.cardId;
  const text = pc.text;
  const effect = cloneEffect(pc.effect);
  state.pendingCard = null;
  state.phase = 'awaiting_end_turn';
  emit(state, events, {
    type: 'CardResolved',
    playerId,
    deck,
    cardId,
    text,
    effect: cloneEffect(effect),
  });

  if (effect.type === 'jailFree') {
    player.jailCards[deck] += 1;
  } else {
    const ids = state.decks[deck] ?? (state.decks[deck] = []);
    if (!ids.includes(cardId)) ids.push(cardId);
  }

  applyCardEffect(state, events, theme, player, effect);
  finalize(state);
}

/* -------------------------------------------------------------------------- */
/*                              Tiro dadi e prigione                          */
/* -------------------------------------------------------------------------- */

function handleJailRoll(state: GameState, events: GameEvent[], theme: Theme, player: PlayerState): void {
  const roll = rollTwoDice(state, events, player.id, true);
  state.rollAgain = false;

  if (roll.doubles) {
    emit(state, events, { type: 'JailRelease', playerId: player.id, method: 'doubles' });
    player.inJail = false;
    player.jailTurns = 0;
    moveForward(state, events, player, roll.total, 'jailRelease', true);
    landOn(state, events, theme, player);
    finalize(state);
    return;
  }

  if (player.jailTurns < 2) {
    player.jailTurns += 1;
    state.phase = 'awaiting_end_turn';
    state.rollAgain = false;
    return;
  }

  // Terzo tentativo fallito: paga € 50 e muove del totale.
  const toPot = state.options.freeParkingJackpot;
  if (player.cash >= JAIL_FINE) {
    player.cash -= JAIL_FINE;
    if (toPot) state.pot += JAIL_FINE;
    emitMoney(state, events, player.id, toPot ? 'pot' : 'bank', JAIL_FINE, 'jailFine');
    emit(state, events, { type: 'JailRelease', playerId: player.id, method: 'thirdFail' });
    player.inJail = false;
    player.jailTurns = 0;
    moveForward(state, events, player, roll.total, 'jailRelease', true);
    landOn(state, events, theme, player);
    finalize(state);
    return;
  }

  createDebt(state, events, player.id, 'bank', JAIL_FINE, 'jailFine', toPot);
  state.resume = { type: 'jailMove', total: roll.total };
}

function handlePayJailFine(state: GameState, events: GameEvent[], playerId: PlayerId): void {
  if (state.phase !== 'awaiting_roll') {
    throw new EngineError('WRONG_PHASE', `Non puoi pagare la multa nella fase '${state.phase}'`);
  }
  if (state.activePlayerId !== playerId) throw new EngineError('NOT_YOUR_TURN', 'Non è il tuo turno');
  const player = activePlayer(state);
  if (!player.inJail) throw new EngineError('NOT_IN_JAIL', 'Non sei in prigione');
  if (player.cash < JAIL_FINE) {
    throw new EngineError('INSUFFICIENT_FUNDS', `Servono € ${JAIL_FINE} per pagare la multa`);
  }
  const toPot = state.options.freeParkingJackpot;
  player.cash -= JAIL_FINE;
  if (toPot) state.pot += JAIL_FINE;
  emitMoney(state, events, player.id, toPot ? 'pot' : 'bank', JAIL_FINE, 'jailFine');
  emit(state, events, { type: 'JailRelease', playerId: player.id, method: 'fine' });
  player.inJail = false;
  player.jailTurns = 0;
  state.rollAgain = false;
  state.lastRoll = null;
}

function handleUseJailCard(
  state: GameState,
  events: GameEvent[],
  theme: Theme,
  playerId: PlayerId,
  commandDeck: DeckId | undefined,
): void {
  if (state.phase !== 'awaiting_roll') {
    throw new EngineError('WRONG_PHASE', `Non puoi usare una carta uscita di prigione nella fase '${state.phase}'`);
  }
  if (state.activePlayerId !== playerId) throw new EngineError('NOT_YOUR_TURN', 'Non è il tuo turno');
  const player = activePlayer(state);
  if (!player.inJail) throw new EngineError('NOT_IN_JAIL', 'Non sei in prigione');

  let deck: DeckId;
  if (commandDeck !== undefined) {
    if (commandDeck !== 'chance' && commandDeck !== 'community') {
      throw new EngineError('INVALID_COMMAND', 'Mazzo non valido');
    }
    if (player.jailCards[commandDeck] <= 0) {
      throw new EngineError('NO_JAIL_CARD', `Nessuna carta uscita di prigione nel mazzo '${commandDeck}'`);
    }
    deck = commandDeck;
  } else if (player.jailCards.chance > 0) {
    deck = 'chance';
  } else if (player.jailCards.community > 0) {
    deck = 'community';
  } else {
    throw new EngineError('NO_JAIL_CARD', 'Non hai carte uscita di prigione');
  }

  player.jailCards[deck] -= 1;
  returnJailFreeCard(state, theme, deck);
  emit(state, events, { type: 'JailRelease', playerId: player.id, method: 'card' });
  player.inJail = false;
  player.jailTurns = 0;
  state.rollAgain = false;
  state.lastRoll = null;
}

function handleRollDice(state: GameState, events: GameEvent[], theme: Theme, playerId: PlayerId): void {
  if (state.phase !== 'awaiting_roll') {
    throw new EngineError('WRONG_PHASE', `Non puoi lanciare i dadi nella fase '${state.phase}'`);
  }
  if (state.activePlayerId !== playerId) throw new EngineError('NOT_YOUR_TURN', 'Non è il tuo turno');
  const player = activePlayer(state);
  if (player.inJail) {
    handleJailRoll(state, events, theme, player);
    return;
  }

  const roll = rollTwoDice(state, events, player.id, false);
  state.rollAgain = false;
  if (roll.doubles) state.doublesCount += 1;
  else state.doublesCount = 0;

  if (roll.doubles && state.doublesCount >= 3) {
    emit(state, events, { type: 'Jailed', playerId: player.id, reason: 'doubles' });
    player.position = 10;
    player.inJail = true;
    player.jailTurns = 0;
    state.doublesCount = 0;
    state.phase = 'awaiting_end_turn';
    state.rollAgain = false;
    return;
  }

  moveForward(state, events, player, roll.total, 'dice', true);
  landOn(state, events, theme, player);
  finalize(state);
}

/* -------------------------------------------------------------------------- */
/*                           Acquisto e asta                                  */
/* -------------------------------------------------------------------------- */

function handleBuyProperty(state: GameState, events: GameEvent[], playerId: PlayerId): void {
  if (state.phase !== 'pending_purchase' || !state.pendingPurchase) {
    throw new EngineError('WRONG_PHASE', `Nessuna proprietà da acquistare (fase '${state.phase}')`);
  }
  if (state.activePlayerId !== playerId || state.pendingPurchase.playerId !== playerId) {
    throw new EngineError('NOT_YOUR_TURN', 'Non è il tuo turno');
  }
  const pp = state.pendingPurchase;
  const player = activePlayer(state);
  const prop = state.properties[pp.spaceIndex];
  if (!prop || prop.owner !== null) {
    throw new EngineError('INVALID_COMMAND', 'La proprietà non è più disponibile');
  }
  if (player.cash < pp.price) {
    throw new EngineError('INSUFFICIENT_FUNDS', `Denaro insufficiente: servono € ${pp.price}`);
  }
  player.cash -= pp.price;
  emitMoney(state, events, player.id, 'bank', pp.price, 'purchase', pp.spaceIndex);
  prop.owner = player.id;
  prop.houses = 0;
  prop.mortgaged = false;
  emit(state, events, {
    type: 'PropertyBought',
    playerId: player.id,
    spaceIndex: pp.spaceIndex,
    price: pp.price,
    viaAuction: false,
  });
  state.pendingPurchase = null;
  finalize(state);
}

function isAuctionClosed(auction: AuctionState): boolean {
  if (auction.activeBidders.length === 0) return true;
  return (
    auction.highestBidder !== null &&
    auction.activeBidders.length === 1 &&
    auction.activeBidders[0] === auction.highestBidder
  );
}

function closeAuction(state: GameState, events: GameEvent[]): void {
  const auction = state.auction;
  if (!auction) return;
  const { spaceIndex, highestBidder, highestBid } = auction;
  emit(state, events, {
    type: 'AuctionEnded',
    spaceIndex,
    winnerId: highestBidder,
    amount: highestBidder ? highestBid : 0,
  });
  if (highestBidder) {
    const winner = requirePlayer(state, highestBidder);
    const prop = state.properties[spaceIndex];
    winner.cash -= highestBid;
    emitMoney(state, events, winner.id, 'bank', highestBid, 'auction', spaceIndex);
    if (prop) {
      prop.owner = winner.id;
      prop.houses = 0;
      prop.mortgaged = false;
    }
    emit(state, events, {
      type: 'PropertyBought',
      playerId: winner.id,
      spaceIndex,
      price: highestBid,
      viaAuction: true,
    });
  }
  state.auction = null;
  finalize(state);
}

function handleDeclineProperty(state: GameState, events: GameEvent[], playerId: PlayerId): void {
  if (state.phase !== 'pending_purchase' || !state.pendingPurchase) {
    throw new EngineError('WRONG_PHASE', `Nessuna proprietà da rifiutare (fase '${state.phase}')`);
  }
  if (state.activePlayerId !== playerId || state.pendingPurchase.playerId !== playerId) {
    throw new EngineError('NOT_YOUR_TURN', 'Non è il tuo turno');
  }
  const { spaceIndex } = state.pendingPurchase;
  state.pendingPurchase = null;
  if (state.options.auction) {
    const bidders = state.players.filter((p) => !p.bankrupt).map((p) => p.id);
    const minBid = state.options.auctionStartBid;
    state.auction = {
      spaceIndex,
      highestBid: 0,
      highestBidder: null,
      activeBidders: [...bidders],
      passed: [],
      minBid,
    };
    state.phase = 'auction';
    emit(state, events, { type: 'AuctionStarted', spaceIndex, minBid, bidders: [...bidders] });
  } else {
    finalize(state);
  }
}

function handlePlaceBid(state: GameState, events: GameEvent[], playerId: PlayerId, command: GameCommand): void {
  if (state.phase !== 'auction' || !state.auction) {
    throw new EngineError('WRONG_PHASE', `Nessuna asta in corso (fase '${state.phase}')`);
  }
  const auction = state.auction;
  if (!auction.activeBidders.includes(playerId)) {
    throw new EngineError('NOT_ACTIVE_BIDDER', 'Non puoi offrire in questa asta');
  }
  if (auction.highestBidder === playerId) {
    throw new EngineError('ALREADY_HIGHEST', 'Sei già il miglior offerente');
  }
  const amount = (command as { amount?: unknown }).amount;
  if (typeof amount !== 'number' || !Number.isInteger(amount)) {
    throw new EngineError('INVALID_COMMAND', 'Offerta non valida');
  }
  if (amount < auction.minBid) {
    throw new EngineError('BID_TOO_LOW', `Offerta troppo bassa: il minimo è ${auction.minBid}`);
  }
  const bidder = requirePlayer(state, playerId);
  if (bidder.cash < amount) {
    throw new EngineError('INSUFFICIENT_FUNDS', `Denaro insufficiente per offrire ${amount}`);
  }
  auction.highestBid = amount;
  auction.highestBidder = playerId;
  auction.minBid = amount + state.options.auctionMinIncrement;
  emit(state, events, { type: 'BidPlaced', playerId, amount, spaceIndex: auction.spaceIndex });
  if (isAuctionClosed(auction)) closeAuction(state, events);
}

function handlePassBid(state: GameState, events: GameEvent[], playerId: PlayerId): void {
  if (state.phase !== 'auction' || !state.auction) {
    throw new EngineError('WRONG_PHASE', `Nessuna asta in corso (fase '${state.phase}')`);
  }
  const auction = state.auction;
  if (!auction.activeBidders.includes(playerId)) {
    throw new EngineError('NOT_ACTIVE_BIDDER', 'Non puoi passare in questa asta');
  }
  if (auction.highestBidder === playerId) {
    throw new EngineError('CANNOT_PASS_AS_HIGHEST', 'Il miglior offerente non può passare');
  }
  auction.activeBidders = auction.activeBidders.filter((id) => id !== playerId);
  auction.passed.push(playerId);
  emit(state, events, { type: 'BidPassed', playerId, spaceIndex: auction.spaceIndex });
  if (isAuctionClosed(auction)) closeAuction(state, events);
}

/* -------------------------------------------------------------------------- */
/*                     Costruzione, vendita, ipoteche                         */
/* -------------------------------------------------------------------------- */

type PropertyActionKind = 'build' | 'sell' | 'mortgage' | 'unmortgage';

function authorizePropertyAction(state: GameState, playerId: PlayerId, kind: PropertyActionKind): PlayerState {
  const player = findPlayer(state, playerId);
  if (!player) throw new EngineError('NOT_YOUR_TURN', 'Giocatore non in partita');
  if (player.bankrupt) throw new EngineError('PLAYER_BANKRUPT', 'Un giocatore fallito non può gestire proprietà');
  switch (state.phase) {
    case 'awaiting_roll':
    case 'awaiting_end_turn':
      return player;
    case 'pending_purchase':
      if (state.activePlayerId !== playerId) {
        throw new EngineError('NOT_YOUR_TURN', 'Solo il giocatore attivo può gestire proprietà durante l’acquisto');
      }
      return player;
    case 'pending_debt':
      if (!state.debt || state.debt.debtorId !== playerId) {
        throw new EngineError('NOT_YOUR_TURN', 'Solo il debitore può gestire proprietà durante la raccolta fondi');
      }
      if (kind === 'build' || kind === 'unmortgage') {
        throw new EngineError('WRONG_PHASE', `Operazione '${kind}' non consentita durante la raccolta fondi`);
      }
      return player;
    default:
      throw new EngineError('WRONG_PHASE', `Operazione non consentita nella fase '${state.phase}'`);
  }
}

function getProperty(
  theme: Theme,
  state: GameState,
  spaceIndex: unknown,
): { space: ThemeSpace; prop: PropertyState; deed: Deed } {
  if (typeof spaceIndex !== 'number' || !Number.isInteger(spaceIndex) || spaceIndex < 0 || spaceIndex >= 40) {
    throw new EngineError('INVALID_SPACE', `Casella non valida: ${String(spaceIndex)}`);
  }
  const space = theme.spaces[spaceIndex];
  const deed = space?.deed;
  if (!space || !deed) {
    throw new EngineError('INVALID_SPACE', `La casella ${spaceIndex} non è una proprietà`);
  }
  const prop = state.properties[space.index];
  if (!prop) throw new EngineError('INVALID_SPACE', `La casella ${space.index} non è una proprietà`);
  return { space, prop, deed };
}

function isStreet(space: ThemeSpace): boolean {
  return space.type === 'street' && space.deed?.kind === 'street';
}

function handleBuildHouse(
  state: GameState,
  events: GameEvent[],
  theme: Theme,
  playerId: PlayerId,
  spaceIndex: unknown,
): void {
  const player = authorizePropertyAction(state, playerId, 'build');
  const { space, prop, deed } = getProperty(theme, state, spaceIndex);
  if (prop.owner !== playerId) throw new EngineError('NOT_OWNER', 'Non possiedi questa proprietà');
  if (deed.kind !== 'street') throw new EngineError('ILLEGAL_BUILD', 'Puoi costruire solo su una strada');
  const group = space.group as ColorGroupId;
  const groupSpaces = theme.spaces.filter((s) => s.type === 'street' && s.group === group);
  const buildWithoutMonopoly = state.options.buildWithoutMonopoly ?? false;
  let relevantSpaces: ThemeSpace[];
  if (buildWithoutMonopoly) {
    // Variante: si costruisce sulle proprie strade del gruppo anche senza il monopolio.
    relevantSpaces = groupSpaces.filter((s) => state.properties[s.index]?.owner === playerId);
    if (relevantSpaces.some((s) => state.properties[s.index]?.mortgaged)) {
      throw new EngineError('ILLEGAL_BUILD', 'Non puoi costruire se una tua proprietà del gruppo è ipotecata');
    }
  } else {
    if (!groupSpaces.every((s) => state.properties[s.index]?.owner === playerId)) {
      throw new EngineError('ILLEGAL_BUILD', 'Devi possedere tutto il gruppo per costruire');
    }
    if (groupSpaces.some((s) => state.properties[s.index]?.mortgaged)) {
      throw new EngineError('ILLEGAL_BUILD', 'Non puoi costruire se una proprietà del gruppo è ipotecata');
    }
    relevantSpaces = groupSpaces;
  }
  const level = prop.houses;
  if (level >= 5) throw new EngineError('ILLEGAL_BUILD', 'C’è già un albergo su questa proprietà');
  const otherLevels = relevantSpaces
    .filter((s) => s.index !== space.index)
    .map((s) => state.properties[s.index]?.houses ?? 0);
  if (buildWithoutMonopoly) {
    // Il minimo non vincola se il giocatore possiede una sola strada del gruppo.
    if (otherLevels.length > 0 && level > Math.min(...otherLevels)) {
      throw new EngineError(
        'ILLEGAL_BUILD',
        'Edificazione non uniforme: costruisci prima sulle altre tue proprietà del gruppo',
      );
    }
  } else {
    const minOther = otherLevels.length > 0 ? Math.min(...otherLevels) : 0;
    if (level > minOther) {
      throw new EngineError(
        'ILLEGAL_BUILD',
        'Edificazione non uniforme: costruisci prima sulle altre proprietà del gruppo',
      );
    }
  }
  const unlimited = state.options.unlimitedBuildings;
  if (!unlimited) {
    if (level === 4) {
      if (state.buildings.hotels < 1) throw new EngineError('ILLEGAL_BUILD', 'Nessun albergo disponibile in banca');
    } else if (state.buildings.houses < 1) {
      throw new EngineError('ILLEGAL_BUILD', 'Nessuna casa disponibile in banca');
    }
  }
  const cost = deed.houseCost;
  if (player.cash < cost) {
    throw new EngineError('INSUFFICIENT_FUNDS', `Denaro insufficiente: la costruzione costa € ${cost}`);
  }
  player.cash -= cost;
  prop.houses = level + 1;
  if (!unlimited) {
    if (level === 4) {
      state.buildings.hotels -= 1;
      state.buildings.houses = Math.min(BASE_HOUSES, state.buildings.houses + 4);
    } else {
      state.buildings.houses -= 1;
    }
  }
  emitMoney(state, events, playerId, 'bank', cost, 'build', space.index);
  emit(state, events, {
    type: 'BuildingBuilt',
    playerId,
    spaceIndex: space.index,
    level: prop.houses as 1 | 2 | 3 | 4 | 5,
  });
}

function handleSellHouse(
  state: GameState,
  events: GameEvent[],
  theme: Theme,
  playerId: PlayerId,
  spaceIndex: unknown,
): void {
  const player = authorizePropertyAction(state, playerId, 'sell');
  const { space, prop, deed } = getProperty(theme, state, spaceIndex);
  if (prop.owner !== playerId) throw new EngineError('NOT_OWNER', 'Non possiedi questa proprietà');
  if (deed.kind !== 'street') throw new EngineError('ILLEGAL_SELL', 'Puoi vendere edifici solo da una strada');
  const level = prop.houses;
  if (level <= 0) throw new EngineError('ILLEGAL_SELL', 'Non ci sono edifici da vendere');
  const group = space.group as ColorGroupId;
  const groupSpaces = theme.spaces.filter((s) => s.type === 'street' && s.group === group);
  const sellWithoutMonopoly = state.options.buildWithoutMonopoly ?? false;
  const relevantSpaces = sellWithoutMonopoly
    ? groupSpaces.filter((s) => state.properties[s.index]?.owner === playerId)
    : groupSpaces;
  const otherLevels = relevantSpaces
    .filter((s) => s.index !== space.index)
    .map((s) => state.properties[s.index]?.houses ?? 0);
  const maxOther = otherLevels.length > 0 ? Math.max(...otherLevels) : 0;
  if (level < maxOther) {
    throw new EngineError(
      'ILLEGAL_SELL',
      sellWithoutMonopoly
        ? 'Vendita non uniforme: vendi prima sulle tue proprietà più edificate del gruppo'
        : 'Vendita non uniforme: vendi prima sulle proprietà più edificate del gruppo',
    );
  }
  const refund = Math.floor(deed.houseCost / 2);
  const unlimited = state.options.unlimitedBuildings;
  if (level === 5) {
    prop.houses = 4;
    if (!unlimited) {
      state.buildings.hotels = Math.min(BASE_HOTELS, state.buildings.hotels + 1);
      state.buildings.houses = Math.max(0, state.buildings.houses - 4);
    }
  } else {
    prop.houses = level - 1;
    if (!unlimited) {
      state.buildings.houses = Math.min(BASE_HOUSES, state.buildings.houses + 1);
    }
  }
  player.cash += refund;
  emitMoney(state, events, 'bank', playerId, refund, 'sellBuilding', space.index);
  emit(state, events, {
    type: 'BuildingSold',
    playerId,
    spaceIndex: space.index,
    level: prop.houses as 0 | 1 | 2 | 3 | 4,
    refund,
  });
}

function handleMortgage(
  state: GameState,
  events: GameEvent[],
  theme: Theme,
  playerId: PlayerId,
  spaceIndex: unknown,
): void {
  const player = authorizePropertyAction(state, playerId, 'mortgage');
  const { space, prop, deed } = getProperty(theme, state, spaceIndex);
  if (prop.owner !== playerId) throw new EngineError('NOT_OWNER', 'Non possiedi questa proprietà');
  if (prop.mortgaged) throw new EngineError('CANNOT_MORTGAGE', 'La proprietà è già ipotecata');
  if (deed.kind === 'street') {
    const group = space.group as ColorGroupId;
    const mortgageWithoutMonopoly = state.options.buildWithoutMonopoly ?? false;
    if (mortgageWithoutMonopoly) {
      const ownedGroupHasBuildings = theme.spaces.some(
        (s) =>
          s.type === 'street' &&
          s.group === group &&
          state.properties[s.index]?.owner === playerId &&
          (state.properties[s.index]?.houses ?? 0) > 0,
      );
      if (ownedGroupHasBuildings) {
        throw new EngineError('CANNOT_MORTGAGE', 'Vendi prima tutti gli edifici delle tue proprietà del gruppo');
      }
    } else {
      const groupHasBuildings = theme.spaces.some(
        (s) => s.type === 'street' && s.group === group && (state.properties[s.index]?.houses ?? 0) > 0,
      );
      if (groupHasBuildings) {
        throw new EngineError('CANNOT_MORTGAGE', 'Vendi prima tutti gli edifici del gruppo');
      }
    }
  }
  prop.mortgaged = true;
  player.cash += deed.mortgage;
  emitMoney(state, events, 'bank', playerId, deed.mortgage, 'mortgage', space.index);
  emit(state, events, {
    type: 'PropertyMortgaged',
    playerId,
    spaceIndex: space.index,
    amount: deed.mortgage,
  });
}

function handleUnmortgage(
  state: GameState,
  events: GameEvent[],
  theme: Theme,
  playerId: PlayerId,
  spaceIndex: unknown,
): void {
  const player = authorizePropertyAction(state, playerId, 'unmortgage');
  const { space, prop, deed } = getProperty(theme, state, spaceIndex);
  if (prop.owner !== playerId) throw new EngineError('NOT_OWNER', 'Non possiedi questa proprietà');
  if (!prop.mortgaged) throw new EngineError('CANNOT_UNMORTGAGE', 'La proprietà non è ipotecata');
  const cost = Math.round(deed.mortgage * 1.1);
  if (player.cash < cost) {
    throw new EngineError('INSUFFICIENT_FUNDS', `Denaro insufficiente: servono € ${cost} per riscattare l’ipoteca`);
  }
  player.cash -= cost;
  prop.mortgaged = false;
  emitMoney(state, events, playerId, 'bank', cost, 'unmortgage', space.index);
  emit(state, events, { type: 'PropertyUnmortgaged', playerId, spaceIndex: space.index, cost });
}

/* -------------------------------------------------------------------------- */
/*                                  Scambi                                    */
/* -------------------------------------------------------------------------- */

function isTradePhase(phase: string): boolean {
  return phase === 'awaiting_roll' || phase === 'awaiting_end_turn' || phase === 'pending_purchase' || phase === 'pending_debt';
}

function parseBundle(raw: unknown): TradeBundle {
  if (!isRecord(raw)) throw new EngineError('INVALID_TRADE', 'Bundle dello scambio non valido');
  const cash = raw.cash;
  const propertyIds = raw.propertyIds;
  const jailCards = raw.jailCards;
  if (typeof cash !== 'number' || !Number.isInteger(cash) || cash < 0) {
    throw new EngineError('INVALID_TRADE', 'Importo in denaro non valido nello scambio');
  }
  if (!Array.isArray(propertyIds) || !propertyIds.every((n) => typeof n === 'number' && Number.isInteger(n))) {
    throw new EngineError('INVALID_TRADE', 'Elenco proprietà non valido nello scambio');
  }
  if (new Set(propertyIds).size !== propertyIds.length) {
    throw new EngineError('INVALID_TRADE', 'Ci sono proprietà duplicate nello stesso bundle');
  }
  if (typeof jailCards !== 'number' || !Number.isInteger(jailCards) || jailCards < 0) {
    throw new EngineError('INVALID_TRADE', 'Numero di carte uscita di prigione non valido nello scambio');
  }
  return { cash, propertyIds: [...(propertyIds as number[])], jailCards };
}

function isBundleEmpty(bundle: TradeBundle): boolean {
  return bundle.cash === 0 && bundle.propertyIds.length === 0 && bundle.jailCards === 0;
}

function validateTradeResources(
  state: GameState,
  theme: Theme,
  player: PlayerState,
  bundle: TradeBundle,
  side: 'give' | 'receive',
): void {
  const label = side === 'give' ? 'chi propone' : 'il destinatario';
  if (player.cash < bundle.cash) {
    throw new EngineError('INVALID_TRADE', `Denaro insufficiente di ${label} per lo scambio`);
  }
  for (const id of bundle.propertyIds) {
    const space = Number.isInteger(id) && id >= 0 && id < 40 ? theme.spaces[id] : undefined;
    const prop = space ? state.properties[id] : undefined;
    if (!space || !space.deed || !prop) {
      throw new EngineError('INVALID_TRADE', `Proprietà ${id} inesistente nello scambio`);
    }
    if (prop.owner !== player.id) {
      throw new EngineError('INVALID_TRADE', `La proprietà ${id} non appartiene a ${label}`);
    }
    if (space.type === 'street' && space.group) {
      const group = space.group;
      const groupHasBuildings = theme.spaces.some(
        (s) => s.type === 'street' && s.group === group && (state.properties[s.index]?.houses ?? 0) > 0,
      );
      if (groupHasBuildings) {
        throw new EngineError('INVALID_TRADE', `Non puoi scambiare la proprietà ${id}: il gruppo ha edifici`);
      }
    }
  }
  const availableCards = player.jailCards.chance + player.jailCards.community;
  if (bundle.jailCards > availableCards) {
    throw new EngineError('INVALID_TRADE', `Carte uscita di prigione insufficienti di ${label}`);
  }
}

function validateOfferState(state: GameState, theme: Theme, offer: TradeOffer): void {
  if (offer.fromPlayerId === offer.toPlayerId) {
    throw new EngineError('INVALID_TRADE', 'Non puoi scambiare con te stesso');
  }
  const from = findPlayer(state, offer.fromPlayerId);
  const to = findPlayer(state, offer.toPlayerId);
  if (!from || !to || from.bankrupt || to.bankrupt) {
    throw new EngineError('INVALID_TRADE', 'Un partecipante dello scambio non è più disponibile');
  }
  const give = parseBundle(offer.give);
  const receive = parseBundle(offer.receive);
  if (isBundleEmpty(give) && isBundleEmpty(receive)) {
    throw new EngineError('INVALID_TRADE', 'Lo scambio non può essere vuoto');
  }
  validateTradeResources(state, theme, from, give, 'give');
  validateTradeResources(state, theme, to, receive, 'receive');
}

function transferJailCards(from: PlayerState, to: PlayerState, count: number): void {
  for (let i = 0; i < count; i++) {
    if (from.jailCards.chance > 0) {
      from.jailCards.chance -= 1;
      to.jailCards.chance += 1;
    } else if (from.jailCards.community > 0) {
      from.jailCards.community -= 1;
      to.jailCards.community += 1;
    } else {
      throw new EngineError('INVALID_TRADE', 'Carte uscita di prigione insufficienti');
    }
  }
}

function handleProposeTrade(
  state: GameState,
  events: GameEvent[],
  theme: Theme,
  playerId: PlayerId,
  command: GameCommand,
): void {
  if (!isTradePhase(state.phase)) {
    throw new EngineError('WRONG_PHASE', `Non puoi proporre scambi nella fase '${state.phase}'`);
  }
  if (state.phase === 'pending_debt' && state.debt && playerId !== state.debt.debtorId) {
    throw new EngineError('NOT_YOUR_TURN', 'Solo il debitore può proporre scambi durante la raccolta fondi');
  }
  const actor = findPlayer(state, playerId);
  if (!actor) throw new EngineError('NOT_YOUR_TURN', 'Giocatore non in partita');
  if (actor.bankrupt) throw new EngineError('INVALID_TRADE', 'Un giocatore fallito non può scambiare');

  const cmd = command as { toPlayerId?: unknown; give?: unknown; receive?: unknown };
  if (typeof cmd.toPlayerId !== 'string') {
    throw new EngineError('INVALID_TRADE', 'Destinatario dello scambio non valido');
  }
  const recipient = findPlayer(state, cmd.toPlayerId);
  if (!recipient || recipient.id === actor.id || recipient.bankrupt) {
    throw new EngineError('INVALID_TRADE', 'Destinatario dello scambio non valido');
  }
  const give = parseBundle(cmd.give);
  const receive = parseBundle(cmd.receive);
  if (isBundleEmpty(give) && isBundleEmpty(receive)) {
    throw new EngineError('INVALID_TRADE', 'Lo scambio non può essere vuoto');
  }
  validateTradeResources(state, theme, actor, give, 'give');
  validateTradeResources(state, theme, recipient, receive, 'receive');

  const tradeId = `t${state.nextTradeSeq++}`;
  const offer: TradeOffer = {
    id: tradeId,
    fromPlayerId: actor.id,
    toPlayerId: recipient.id,
    give: cloneBundle(give),
    receive: cloneBundle(receive),
  };
  state.trades.push(offer);
  emit(state, events, {
    type: 'TradeProposed',
    tradeId,
    fromPlayerId: actor.id,
    toPlayerId: recipient.id,
    give: cloneBundle(give),
    receive: cloneBundle(receive),
  });
}

function handleRespondTrade(
  state: GameState,
  events: GameEvent[],
  theme: Theme,
  playerId: PlayerId,
  command: GameCommand,
): void {
  if (!isTradePhase(state.phase)) {
    throw new EngineError('WRONG_PHASE', `Non puoi rispondere a scambi nella fase '${state.phase}'`);
  }
  const cmd = command as { tradeId?: unknown; accept?: unknown };
  if (typeof cmd.tradeId !== 'string') throw new EngineError('INVALID_COMMAND', 'tradeId mancante');
  const index = state.trades.findIndex((t) => t.id === cmd.tradeId);
  if (index < 0) throw new EngineError('TRADE_NOT_FOUND', `Offerta '${cmd.tradeId}' non trovata`);
  const offer = state.trades[index];
  if (offer.toPlayerId !== playerId) {
    throw new EngineError('NOT_TRADE_RECIPIENT', 'Solo il destinatario può rispondere a questa offerta');
  }
  if (typeof cmd.accept !== 'boolean') throw new EngineError('INVALID_COMMAND', 'Risposta non valida');
  const actor = findPlayer(state, playerId);
  if (!actor || actor.bankrupt) throw new EngineError('INVALID_TRADE', 'Giocatore fallito o non valido');

  if (!cmd.accept) {
    state.trades.splice(index, 1);
    emit(state, events, {
      type: 'TradeDeclined',
      tradeId: offer.id,
      fromPlayerId: offer.fromPlayerId,
      toPlayerId: offer.toPlayerId,
    });
    return;
  }

  validateOfferState(state, theme, offer);
  const proposer = requirePlayer(state, offer.fromPlayerId);
  const recipient = requirePlayer(state, offer.toPlayerId);
  const give = cloneBundle(offer.give);
  const receive = cloneBundle(offer.receive);

  if (give.cash > 0) {
    proposer.cash -= give.cash;
    recipient.cash += give.cash;
    emitMoney(state, events, proposer.id, recipient.id, give.cash, 'trade');
  }
  if (receive.cash > 0) {
    recipient.cash -= receive.cash;
    proposer.cash += receive.cash;
    emitMoney(state, events, recipient.id, proposer.id, receive.cash, 'trade');
  }
  for (const id of give.propertyIds) {
    const prop = state.properties[id];
    prop.owner = recipient.id;
    prop.houses = 0;
  }
  for (const id of receive.propertyIds) {
    const prop = state.properties[id];
    prop.owner = proposer.id;
    prop.houses = 0;
  }
  transferJailCards(proposer, recipient, give.jailCards);
  transferJailCards(recipient, proposer, receive.jailCards);

  state.trades.splice(index, 1);
  emit(state, events, {
    type: 'TradeAccepted',
    tradeId: offer.id,
    fromPlayerId: offer.fromPlayerId,
    toPlayerId: offer.toPlayerId,
  });
}

function handleCancelTrade(state: GameState, events: GameEvent[], playerId: PlayerId, command: GameCommand): void {
  const cmd = command as { tradeId?: unknown };
  if (typeof cmd.tradeId !== 'string') throw new EngineError('INVALID_COMMAND', 'tradeId mancante');
  const index = state.trades.findIndex((t) => t.id === cmd.tradeId);
  if (index < 0) throw new EngineError('TRADE_NOT_FOUND', `Offerta '${cmd.tradeId}' non trovata`);
  const offer = state.trades[index];
  if (offer.fromPlayerId !== playerId) {
    throw new EngineError('NOT_TRADE_PROPOSER', 'Solo il proponente può annullare lo scambio');
  }
  state.trades.splice(index, 1);
  emit(state, events, {
    type: 'TradeCancelled',
    tradeId: offer.id,
    fromPlayerId: offer.fromPlayerId,
    toPlayerId: offer.toPlayerId,
  });
}

/* -------------------------------------------------------------------------- */
/*                           Debiti, bancarotta, turni                        */
/* -------------------------------------------------------------------------- */

/** Oltre questa soglia si tiene un campione su due: il grafico resta leggibile e lo stato piccolo. */
const MAX_WORTH_SAMPLES = 200;

function recordWorth(state: GameState, theme: Theme): void {
  const stats = state.stats;
  if (!stats) return;
  stats.worth.push({ turn: state.turnNumber, values: state.players.map((p) => netWorth(state, p.id, theme)) });
  if (stats.worth.length > MAX_WORTH_SAMPLES) stats.worth = stats.worth.filter((_, i) => i % 2 === 0);
}

function endGame(state: GameState, events: GameEvent[], theme: Theme, winnerId: PlayerId, byLimit: boolean): void {
  recordWorth(state, theme);
  state.winnerId = winnerId;
  state.phase = 'game_over';
  state.pendingPurchase = null;
  state.auction = null;
  state.pendingCard = null;
  state.debt = null;
  state.resume = null;
  state.debtQueue = [];
  state.rollAgain = false;
  const standings = computeStandings(state, theme);
  emit(state, events, { type: 'GameEnded', winnerId, standings, ...(byLimit ? { byLimit } : {}) });
}

/** Chiude il turno di `fromId`: tocca al prossimo, oppure la partita finisce se il limite è raggiunto. */
function passTurn(state: GameState, events: GameEvent[], theme: Theme, fromId: PlayerId): void {
  const turnLimit = state.options.turnLimit ?? 0;
  if (state.finalTurn || (turnLimit > 0 && state.turnNumber >= turnLimit * state.players.length)) {
    endGame(state, events, theme, computeStandings(state, theme)[0]!.playerId, true);
    return;
  }
  recordWorth(state, theme);
  const next = nextNonBankrupt(state, fromId);
  emit(state, events, { type: 'TurnEnded', playerId: fromId, nextPlayerId: next.id });
  beginTurn(state, events, next, state.turnNumber + 1);
}

/** Tempo scaduto: segna quello in corso come ultimo turno. */
export function startFinalTurn(state: GameState): CommandResult {
  if (state.phase === 'game_over' || state.finalTurn) {
    return { ok: false, code: 'WRONG_PHASE', message: 'La partita è già alla fine.' };
  }
  const draft = cloneJson(state);
  const events: GameEvent[] = [];
  draft.finalTurn = true;
  emit(draft, events, { type: 'TimeExpired' });
  return { ok: true, state: draft, events };
}

function beginTurn(state: GameState, events: GameEvent[], next: PlayerState, turnNumber: number): void {
  state.activePlayerId = next.id;
  state.turnNumber = turnNumber;
  state.doublesCount = 0;
  state.rollAgain = false;
  state.lastRoll = null;
  state.pendingPurchase = null;
  state.auction = null;
  state.pendingCard = null;
  state.debt = null;
  state.resume = null;
  state.debtQueue = [];
  state.phase = 'awaiting_roll';
  emit(state, events, {
    type: 'TurnStarted',
    playerId: next.id,
    turnNumber,
    rollAgain: false,
    inJail: next.inJail,
  });
}

function handleEndTurn(state: GameState, events: GameEvent[], theme: Theme, playerId: PlayerId): void {
  if (state.phase !== 'awaiting_end_turn') {
    throw new EngineError('WRONG_PHASE', `Non puoi terminare il turno nella fase '${state.phase}'`);
  }
  if (state.activePlayerId !== playerId) throw new EngineError('NOT_YOUR_TURN', 'Non è il tuo turno');
  passTurn(state, events, theme, playerId);
}

function handlePayDebt(state: GameState, events: GameEvent[], theme: Theme, playerId: PlayerId): void {
  if (state.phase !== 'pending_debt' || !state.debt) {
    throw new EngineError('NO_DEBT', 'Nessun debito da pagare');
  }
  const debt: DebtState = { ...state.debt };
  if (playerId !== debt.debtorId) {
    throw new EngineError('NOT_YOUR_TURN', 'Solo il debitore può pagare il debito');
  }
  const debtor = requirePlayer(state, playerId);
  if (debtor.cash < debt.amount) {
    throw new EngineError('CANNOT_PAY', `Denaro insufficiente: devi € ${debt.amount}`);
  }
  const toPot = debt.creditorId === 'bank' ? Boolean(debt.toPot) : false;
  debtor.cash -= debt.amount;
  if (debt.creditorId === 'bank') {
    if (toPot) state.pot += debt.amount;
  } else {
    requirePlayer(state, debt.creditorId).cash += debt.amount;
  }
  const to: MoneyParty = debt.creditorId === 'bank' ? (toPot ? 'pot' : 'bank') : debt.creditorId;
  emitMoney(state, events, debtor.id, to, debt.amount, moneyReasonFromDebt(debt.reason));
  emit(state, events, { type: 'DebtPaid', debtorId: debtor.id, creditorId: debt.creditorId, amount: debt.amount });
  state.debt = null;

  const resume = state.resume ?? null;
  state.resume = null;

  if (resume) {
    if (resume.type === 'jailMove') {
      emit(state, events, { type: 'JailRelease', playerId: debtor.id, method: 'thirdFail' });
      debtor.inJail = false;
      debtor.jailTurns = 0;
      moveForward(state, events, debtor, resume.total, 'jailRelease', true);
      landOn(state, events, theme, debtor);
    } else if (resume.type === 'payEach') {
      for (const recipientId of resume.recipients) {
        const recipient = findPlayer(state, recipientId);
        if (!recipient || recipient.bankrupt) continue;
        recipient.cash += resume.amount;
        emitMoney(state, events, 'bank', recipientId, resume.amount, 'card');
      }
    }
  }

  advanceDebtQueue(state, events);
}

/** Dopo un debito chiuso: apre il prossimo in coda oppure riprende il turno. */
function advanceDebtQueue(state: GameState, events: GameEvent[]): void {
  // Un eventuale atterraggio dopo resume può aver creato un nuovo stato pendente.
  if (state.pendingPurchase || state.pendingCard || state.debt) {
    finalize(state);
    return;
  }

  const queue = state.debtQueue ?? [];
  if (queue.length > 0) {
    const next = queue.shift() as CardPaymentQueueItem;
    state.debtQueue = queue;
    state.debt = { debtorId: next.debtorId, creditorId: next.creditorId, amount: next.amount, reason: 'card' };
    state.phase = 'pending_debt';
    emit(state, events, {
      type: 'DebtStarted',
      debtorId: next.debtorId,
      creditorId: next.creditorId,
      amount: next.amount,
      reason: 'card',
    });
    return;
  }
  state.debtQueue = [];
  finalize(state);
}

/** Vende alla banca, a metà prezzo, tutti gli edifici del giocatore. Ritorna il ricavato. */
function liquidateBuildings(state: GameState, theme: Theme, debtor: PlayerState): number {
  const unlimited = state.options.unlimitedBuildings;
  let proceeds = 0;
  for (const space of theme.spaces) {
    if (space.type !== 'street' || !space.deed || space.deed.kind !== 'street') continue;
    const prop = state.properties[space.index];
    if (!prop || prop.owner !== debtor.id) continue;
    const level = prop.houses;
    if (level <= 0) continue;
    proceeds += level * Math.floor(space.deed.houseCost / 2);
    if (!unlimited) {
      if (level === 5) {
        state.buildings.hotels = Math.min(BASE_HOTELS, state.buildings.hotels + 1);
        state.buildings.houses = Math.min(BASE_HOUSES, state.buildings.houses + 4);
      } else {
        state.buildings.houses = Math.min(BASE_HOUSES, state.buildings.houses + level);
      }
    }
    prop.houses = 0;
  }
  return proceeds;
}

/**
 * Liquidazione ed eliminazione del giocatore fallito: vende gli edifici a metà prezzo,
 * trasferisce contanti e proprietà al creditore (o alla banca), emette Bankrupt e
 * GameEnded se resta un solo giocatore. Ritorna true se la partita è terminata.
 */
function applyBankruptcyElimination(
  state: GameState,
  events: GameEvent[],
  theme: Theme,
  debtor: PlayerState,
  creditorId: PlayerId | 'bank',
  withdrawn = false,
): boolean {
  const totalCash = debtor.cash + liquidateBuildings(state, theme, debtor);
  debtor.cash = 0;

  // Le offerte di scambio che coinvolgono il fallito decadono.
  state.trades = state.trades.filter((t) => t.fromPlayerId !== debtor.id && t.toPlayerId !== debtor.id);

  if (creditorId !== 'bank') {
    const creditor = requirePlayer(state, creditorId);
    creditor.cash += totalCash;
    for (const space of theme.spaces) {
      if (!space.deed) continue;
      const prop = state.properties[space.index];
      if (prop && prop.owner === debtor.id) {
        prop.owner = creditor.id;
        prop.houses = 0;
        // ipoteca invariata, nessun interesse sul trasferimento
      }
    }
    creditor.jailCards.chance += debtor.jailCards.chance;
    creditor.jailCards.community += debtor.jailCards.community;
    debtor.jailCards = { chance: 0, community: 0 };
  } else {
    for (const space of theme.spaces) {
      if (!space.deed) continue;
      const prop = state.properties[space.index];
      if (prop && prop.owner === debtor.id) {
        prop.owner = null;
        prop.houses = 0;
        prop.mortgaged = false;
      }
    }
    const chanceCards = debtor.jailCards.chance;
    const communityCards = debtor.jailCards.community;
    debtor.jailCards = { chance: 0, community: 0 };
    returnJailFreeCards(state, theme, 'chance', chanceCards);
    returnJailFreeCards(state, theme, 'community', communityCards);
  }

  debtor.bankrupt = true;
  debtor.inJail = false;
  debtor.jailTurns = 0;
  state.doublesCount = 0;
  state.rollAgain = false;

  emit(state, events, { type: 'Bankrupt', playerId: debtor.id, creditorId, ...(withdrawn ? { withdrawn } : {}) });

  const remaining = state.players.filter((p) => !p.bankrupt);
  if (remaining.length <= 1) {
    endGame(state, events, theme, remaining[0]!.id, false);
    return true;
  }
  return false;
}

function handleDeclareBankruptcy(state: GameState, events: GameEvent[], theme: Theme, playerId: PlayerId): void {
  if (state.phase !== 'pending_debt' || !state.debt) {
    throw new EngineError('NO_DEBT', 'Nessun debito da dichiarare');
  }
  if (playerId !== state.debt.debtorId) {
    throw new EngineError('NOT_YOUR_TURN', 'Solo il debitore può dichiarare bancarotta');
  }
  const debt: DebtState = { ...state.debt };
  const creditorId = debt.creditorId;
  state.debt = null;
  state.debtQueue = [];
  state.resume = null;

  const debtor = requirePlayer(state, playerId);
  if (applyBankruptcyElimination(state, events, theme, debtor, creditorId)) return;

  // Il turno passa al prossimo giocatore non fallito dopo l'attuale giocatore attivo.
  passTurn(state, events, theme, state.activePlayerId);
}

/* -------------------------------------------------------------------------- */
/*                              Dispatch comandi                             */
/* -------------------------------------------------------------------------- */

function handleCommand(
  state: GameState,
  playerId: PlayerId,
  command: GameCommand,
  theme: Theme,
  events: GameEvent[],
): void {
  if (!command || typeof command !== 'object' || typeof (command as { type?: unknown }).type !== 'string') {
    throw new EngineError('INVALID_COMMAND', 'Comando non valido');
  }
  if (state.phase === 'game_over') {
    throw new EngineError('WRONG_PHASE', 'La partita è terminata');
  }
  switch (command.type) {
    case 'ROLL_DICE':
      handleRollDice(state, events, theme, playerId);
      return;
    case 'END_TURN':
      handleEndTurn(state, events, theme, playerId);
      return;
    case 'BUY_PROPERTY':
      handleBuyProperty(state, events, playerId);
      return;
    case 'DECLINE_PROPERTY':
      handleDeclineProperty(state, events, playerId);
      return;
    case 'PLACE_BID':
      handlePlaceBid(state, events, playerId, command);
      return;
    case 'PASS_BID':
      handlePassBid(state, events, playerId);
      return;
    case 'RESOLVE_CARD':
      handleResolveCard(state, events, theme, playerId);
      return;
    case 'PAY_DEBT':
      handlePayDebt(state, events, theme, playerId);
      return;
    case 'DECLARE_BANKRUPTCY':
      handleDeclareBankruptcy(state, events, theme, playerId);
      return;
    case 'PAY_JAIL_FINE':
      handlePayJailFine(state, events, playerId);
      return;
    case 'USE_JAIL_CARD': {
      const deck = (command as { deck?: unknown }).deck;
      if (deck !== undefined && deck !== 'chance' && deck !== 'community') {
        throw new EngineError('INVALID_COMMAND', 'Mazzo non valido');
      }
      handleUseJailCard(state, events, theme, playerId, deck as DeckId | undefined);
      return;
    }
    case 'BUILD_HOUSE':
      handleBuildHouse(state, events, theme, playerId, (command as { spaceIndex?: unknown }).spaceIndex);
      return;
    case 'SELL_HOUSE':
      handleSellHouse(state, events, theme, playerId, (command as { spaceIndex?: unknown }).spaceIndex);
      return;
    case 'MORTGAGE_PROPERTY':
      handleMortgage(state, events, theme, playerId, (command as { spaceIndex?: unknown }).spaceIndex);
      return;
    case 'UNMORTGAGE_PROPERTY':
      handleUnmortgage(state, events, theme, playerId, (command as { spaceIndex?: unknown }).spaceIndex);
      return;
    case 'PROPOSE_TRADE':
      handleProposeTrade(state, events, theme, playerId, command);
      return;
    case 'RESPOND_TRADE':
      handleRespondTrade(state, events, theme, playerId, command);
      return;
    case 'CANCEL_TRADE':
      handleCancelTrade(state, events, playerId, command);
      return;
    default:
      throw new EngineError('INVALID_COMMAND', `Tipo di comando sconosciuto '${String((command as { type?: unknown }).type)}'`);
  }
}

/**
 * Applica un comando allo stato senza mutare l'input.
 * In caso di errore restituisce { ok:false, code, message } senza eventi né modifiche.
 */
export function applyCommand(
  state: GameState,
  playerId: PlayerId,
  command: GameCommand,
  theme: Theme,
): CommandResult {
  try {
    const draft = cloneJson(state);
    draft.resume = draft.resume ?? null;
    draft.debtQueue = draft.debtQueue ?? [];
    const events: GameEvent[] = [];
    handleCommand(draft, playerId, command, theme, events);
    passTurnIfActiveLeft(draft, events, theme);
    return { ok: true, state: draft, events };
  } catch (error) {
    if (error instanceof EngineError) {
      return { ok: false, code: error.code, message: error.message };
    }
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, code: 'INVALID_COMMAND', message: `Comando non valido: ${message}` };
  }
}

/** Il giocatore attivo può essersi ritirato durante l'asta: quando questa si chiude, il turno passa. */
function passTurnIfActiveLeft(state: GameState, events: GameEvent[], theme: Theme): void {
  if (state.phase !== 'awaiting_roll' && state.phase !== 'awaiting_end_turn') return;
  const current = activePlayer(state);
  if (current.bankrupt) passTurn(state, events, theme, current.id);
}

/**
 * Un giocatore lascia definitivamente la partita, in qualsiasi fase e anche fuori dal suo turno.
 * Proprietà, contanti e carte tornano alla banca. Se ha un debito aperto con un altro giocatore,
 * prima lo salda per quanto permettono i contanti e la vendita degli edifici.
 */
export function withdrawPlayer(state: GameState, playerId: PlayerId, theme: Theme): CommandResult {
  try {
    const draft = cloneJson(state);
    draft.resume = draft.resume ?? null;
    draft.debtQueue = draft.debtQueue ?? [];
    if (draft.phase === 'game_over') throw new EngineError('WRONG_PHASE', 'La partita è terminata');
    const player = requirePlayer(draft, playerId);
    if (player.bankrupt) throw new EngineError('INVALID_COMMAND', 'Il giocatore è già fuori dalla partita');

    const events: GameEvent[] = [];
    const wasActive = draft.activePlayerId === player.id;
    const { doublesCount, rollAgain } = draft;

    // La carta che stava leggendo torna in fondo al mazzo.
    if (draft.pendingCard?.playerId === player.id) {
      const { deck, cardId } = draft.pendingCard;
      if (!draft.decks[deck].includes(cardId)) draft.decks[deck].push(cardId);
      draft.pendingCard = null;
    }
    if (draft.pendingPurchase?.playerId === player.id) draft.pendingPurchase = null;

    const wasDebtor = draft.debt?.debtorId === player.id;
    if (draft.debt && wasDebtor) {
      const { creditorId, amount, reason } = draft.debt;
      if (creditorId !== 'bank') {
        player.cash += liquidateBuildings(draft, theme, player);
        const paid = Math.min(player.cash, amount);
        if (paid > 0) {
          player.cash -= paid;
          requirePlayer(draft, creditorId).cash += paid;
          emitMoney(draft, events, player.id, creditorId, paid, moneyReasonFromDebt(reason));
        }
      }
      draft.debt = null;
      draft.resume = null;
    } else if (draft.debt?.creditorId === player.id) {
      draft.debt.creditorId = 'bank';
    }
    draft.debtQueue = draft.debtQueue.filter((d) => d.debtorId !== player.id && d.creditorId !== player.id);

    if (applyBankruptcyElimination(draft, events, theme, player, 'bank', true)) {
      return { ok: true, state: draft, events };
    }
    if (!wasActive) {
      draft.doublesCount = doublesCount;
      draft.rollAgain = rollAgain;
    }

    const auction = draft.auction;
    if (auction) {
      auction.activeBidders = auction.activeBidders.filter((id) => id !== player.id);
      auction.passed = auction.passed.filter((id) => id !== player.id);
      if (auction.highestBidder === player.id) {
        // L'offerta decade: chi è ancora in asta riparte dalla base.
        auction.highestBidder = null;
        auction.highestBid = 0;
        auction.minBid = draft.options.auctionStartBid;
      }
      if (isAuctionClosed(auction)) closeAuction(draft, events);
      passTurnIfActiveLeft(draft, events, theme);
    } else if (wasActive) {
      passTurn(draft, events, theme, player.id);
    } else if (wasDebtor) {
      advanceDebtQueue(draft, events);
    }
    return { ok: true, state: draft, events };
  } catch (error) {
    if (error instanceof EngineError) {
      return { ok: false, code: error.code, message: error.message };
    }
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, code: 'INVALID_COMMAND', message: `Comando non valido: ${message}` };
  }
}

/**
 * Strumento amministrativo (console/host): dichiara fallito un giocatore nella fase di attesa
 * (`awaiting_roll`, `awaiting_end_turn` o `pending_debt`) senza attendere un debito.
 * I beni vanno al creditore indicato oppure alla banca; se il fallito è il giocatore attivo,
 * il turno passa al prossimo non fallito, altrimenti il turno corrente resta invariato.
 */
export function forceBankruptcy(
  state: GameState,
  targetPlayerId: PlayerId,
  creditorId: PlayerId | 'bank',
  theme: Theme,
): CommandResult {
  try {
    const draft = cloneJson(state);
    draft.resume = draft.resume ?? null;
    draft.debtQueue = draft.debtQueue ?? [];
    if (draft.phase === 'game_over') {
      throw new EngineError('WRONG_PHASE', 'La partita è terminata');
    }
    if (
      draft.phase !== 'awaiting_roll' &&
      draft.phase !== 'awaiting_end_turn' &&
      draft.phase !== 'pending_debt'
    ) {
      throw new EngineError('WRONG_PHASE', `Bancarotta forzata non disponibile nella fase '${draft.phase}'`);
    }
    const debtor = requirePlayer(draft, targetPlayerId);
    if (debtor.bankrupt) throw new EngineError('INVALID_COMMAND', 'Il giocatore è già fallito');
    if (creditorId !== 'bank') {
      if (creditorId === debtor.id) {
        throw new EngineError('INVALID_COMMAND', 'Il creditore non può essere il fallito');
      }
      const creditor = requirePlayer(draft, creditorId);
      if (creditor.bankrupt) throw new EngineError('INVALID_COMMAND', 'Il creditore è già fallito');
    }
    if (draft.phase === 'pending_debt') {
      draft.debt = null;
      draft.debtQueue = [];
      draft.resume = null;
    }

    const events: GameEvent[] = [];
    const wasActive = draft.activePlayerId === debtor.id;
    const gameOver = applyBankruptcyElimination(draft, events, theme, debtor, creditorId);
    if (!gameOver && wasActive) {
      passTurn(draft, events, theme, debtor.id);
    }
    return { ok: true, state: draft, events };
  } catch (error) {
    if (error instanceof EngineError) {
      return { ok: false, code: error.code, message: error.message };
    }
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, code: 'INVALID_COMMAND', message: `Comando non valido: ${message}` };
  }
}

/** Utilità interna riesportata per i test: tipo evento senza seq. */
export type { EventInput };

/**
 * Strumento amministrativo (console/host): assegna al giocatore indicato tutte le strade
 * del gruppo colore scelto, senza movimenti di denaro. Case e ipoteche restano sulla casella.
 * Disponibile solo tra un turno e l'altro (`awaiting_roll` / `awaiting_end_turn`).
 */
export function grantMonopoly(
  state: GameState,
  targetPlayerId: PlayerId,
  group: ColorGroupId,
  theme: Theme,
): CommandResult {
  try {
    const draft = cloneJson(state);
    draft.resume = draft.resume ?? null;
    draft.debtQueue = draft.debtQueue ?? [];
    if (draft.phase === 'game_over') {
      throw new EngineError('WRONG_PHASE', 'La partita è terminata');
    }
    if (draft.phase !== 'awaiting_roll' && draft.phase !== 'awaiting_end_turn') {
      throw new EngineError('WRONG_PHASE', `Assegnazione del monopolio non disponibile nella fase '${draft.phase}'`);
    }
    const target = requirePlayer(draft, targetPlayerId);
    if (target.bankrupt) throw new EngineError('INVALID_COMMAND', 'Il giocatore è fallito');
    const groupSpaces = theme.spaces.filter((s) => s.type === 'street' && s.group === group);
    if (groupSpaces.length === 0) {
      throw new EngineError('INVALID_GROUP', `Gruppo colore '${String(group)}' non valido`);
    }
    for (const space of groupSpaces) {
      const prop = draft.properties[space.index];
      if (!prop) throw new EngineError('INVALID_SPACE', `Proprietà mancante per la casella ${space.index}`);
      prop.owner = target.id;
    }
    const events: GameEvent[] = [];
    emit(draft, events, {
      type: 'PropertiesGranted',
      playerId: target.id,
      group,
      spaceIndices: groupSpaces.map((space) => space.index),
    });
    return { ok: true, state: draft, events };
  } catch (error) {
    if (error instanceof EngineError) {
      return { ok: false, code: error.code, message: error.message };
    }
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, code: 'INVALID_COMMAND', message: `Comando non valido: ${message}` };
  }
}
