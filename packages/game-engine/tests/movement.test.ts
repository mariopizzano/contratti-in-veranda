import { describe, expect, it } from 'vitest';
import type { GameEvent, GameState } from '@monopoly/protocol';
import {
  P1,
  P2,
  P3,
  expectErr,
  forceDice,
  makeGame,
  ok,
  playerOf,
  setCash,
  setJail,
  setNextCard,
  setOwner,
  setPosition,
  startTurnFor,
  type TestGame,
} from './fixture';

function eventsOf<T extends GameEvent['type']>(events: GameEvent[], type: T): Extract<GameEvent, { type: T }>[] {
  return events.filter((e) => e.type === type) as Extract<GameEvent, { type: T }>[];
}

describe('movimento, stipendio e doppi', () => {
  it('muove con path, passedGo e stipendio senza MoneyTransferred', () => {
    const game = makeGame({}, 3);
    startTurnFor(game, P1);
    setPosition(game.state, P1, 33); // Imprevisti
    forceDice(game.state, 3, 4); // 7 -> 0 (VIA)
    const res = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(res.events.map((e) => e.type)).toEqual(['DiceRolled', 'TokenMoved']);
    const rolled = res.events[0] as Extract<GameEvent, { type: 'DiceRolled' }>;
    expect(rolled).toMatchObject({ playerId: P1, dice: [3, 4], total: 7, doubles: false, inJail: false });
    const moved = res.events[1] as Extract<GameEvent, { type: 'TokenMoved' }>;
    expect(moved).toEqual({
      seq: moved.seq,
      type: 'TokenMoved',
      playerId: P1,
      from: 33,
      to: 0,
      path: [34, 35, 36, 37, 38, 39, 0],
      passedGo: true,
      salary: 200,
      reason: 'dice',
    });
    expect(playerOf(res.state, P1).position).toBe(0);
    expect(playerOf(res.state, P1).cash).toBe(1700);
    expect(res.state.lastRoll).toEqual({ dice: [3, 4], total: 7, doubles: false });
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.rollAgain).toBe(false);
  });

  it('stipendio doppio (M400) solo atterrando esattamente sul VIA con doubleGoSalary', () => {
    const game = makeGame({ doubleGoSalary: true });
    startTurnFor(game, P1);
    setPosition(game.state, P1, 37);
    forceDice(game.state, 1, 2); // 3 -> 0
    const res = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    const moved = res.events[1] as Extract<GameEvent, { type: 'TokenMoved' }>;
    expect(moved.to).toBe(0);
    expect(moved.passedGo).toBe(true);
    expect(moved.salary).toBe(400);
    expect(playerOf(res.state, P1).cash).toBe(1900);

    // passando oltre il VIA senza atterrarci: stipendio normale
    const game2 = makeGame({ doubleGoSalary: true });
    startTurnFor(game2, P1);
    setPosition(game2.state, P1, 36);
    forceDice(game2.state, 2, 3); // 5 -> 41 -> 1 (Via brown 1, libera)
    const res2 = ok(game2.state, P1, { type: 'ROLL_DICE' }, game2.theme);
    const moved2 = res2.events[1] as Extract<GameEvent, { type: 'TokenMoved' }>;
    expect(moved2.to).toBe(1);
    expect(moved2.passedGo).toBe(true);
    expect(moved2.salary).toBe(200);
    expect(playerOf(res2.state, P1).cash).toBe(1500 + 200);

    // senza opzione: 200 anche atterrando sul VIA
    const game3 = makeGame({ doubleGoSalary: false });
    startTurnFor(game3, P1);
    setPosition(game3.state, P1, 37);
    forceDice(game3.state, 1, 2);
    const res3 = ok(game3.state, P1, { type: 'ROLL_DICE' }, game3.theme);
    expect((res3.events[1] as Extract<GameEvent, { type: 'TokenMoved' }>).salary).toBe(200);
  });

  it('non dà stipendio se non passa dal VIA', () => {
    const game = makeGame({ auction: false });
    startTurnFor(game, P1);
    setPosition(game.state, P1, 0);
    forceDice(game.state, 2, 3); // 5 -> stazione libera
    const res = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    const moved = res.events[1] as Extract<GameEvent, { type: 'TokenMoved' }>;
    expect(moved).toMatchObject({ from: 0, to: 5, path: [1, 2, 3, 4, 5], passedGo: false, salary: 0, reason: 'dice' });
    expect(res.events.map((e) => e.type)).toEqual(['DiceRolled', 'TokenMoved', 'PropertyOffered']);
    expect(res.state.phase).toBe('pending_purchase');
    expect(res.state.pendingPurchase).toEqual({ spaceIndex: 5, playerId: P1, price: 200 });
  });

  it('doppio: stesso giocatore rilancia senza nuovo TurnStarted', () => {
    const game = makeGame({ auction: false }, 2);
    startTurnFor(game, P1);
    setPosition(game.state, P1, 0);
    forceDice(game.state, 2, 2); // 4 -> tassa 200
    const r1 = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(r1.events.map((e) => e.type)).toEqual(['DiceRolled', 'TokenMoved', 'MoneyTransferred']);
    expect(r1.state.phase).toBe('awaiting_roll');
    expect(r1.state.rollAgain).toBe(true);
    expect(r1.state.activePlayerId).toBe(P1);
    expect(r1.state.doublesCount).toBe(1);
    expect(playerOf(r1.state, P1).cash).toBe(1300);
    expect(playerOf(r1.state, P1).position).toBe(4);

    // secondo tiro non doppio: atterra su strada libera a 8, rifiuta (senza asta) -> fine turno
    forceDice(r1.state, 1, 3); // 4 -> 8
    const r2 = ok(r1.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(r2.state.phase).toBe('pending_purchase');
    const r3 = ok(r2.state, P1, { type: 'DECLINE_PROPERTY' }, game.theme);
    expect(r3.state.phase).toBe('awaiting_end_turn');
    expect(r3.state.rollAgain).toBe(false);
    expect(r3.state.doublesCount).toBe(0);
    expect(r3.state.turnNumber).toBe(1);
  });

  it('terzo doppio consecutivo: Jailed doubles senza movimento e fine turno', () => {
    const game = makeGame({ auction: false }, 2);
    startTurnFor(game, P1);
    setPosition(game.state, P1, 0);
    setNextCard(game.state, 'community', 'cc-02'); // avanti fino al Parcheggio (20)
    forceDice(game.state, 1, 1); // 2 -> Imprevisti
    const r1 = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(r1.state.phase).toBe('pending_card');
    expect(r1.state.doublesCount).toBe(1);
    expect(eventsOf(r1.events, 'CardRevealed')[0].cardId).toBe('cc-02');
    const c1 = ok(r1.state, P1, { type: 'RESOLVE_CARD' }, game.theme);
    expect(c1.state.phase).toBe('awaiting_roll');
    expect(c1.state.rollAgain).toBe(true);
    expect(playerOf(c1.state, P1).position).toBe(20);
    expect(c1.state.doublesCount).toBe(1);

    setNextCard(c1.state, 'chance', 'ch-08'); // riscuoti 50
    forceDice(c1.state, 1, 1); // 22 -> Probabilità
    const r2 = ok(c1.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(r2.state.phase).toBe('pending_card');
    expect(r2.state.doublesCount).toBe(2);
    const c2 = ok(r2.state, P1, { type: 'RESOLVE_CARD' }, game.theme);
    expect(c2.state.phase).toBe('awaiting_roll');
    expect(c2.state.rollAgain).toBe(true);
    expect(c2.state.doublesCount).toBe(2);
    expect(playerOf(c2.state, P1).position).toBe(22);
    const cashBefore = playerOf(c2.state, P1).cash;

    forceDice(c2.state, 1, 1); // terzo doppio -> prigione, nessun movimento
    const r3 = ok(c2.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(r3.events.map((e) => e.type)).toEqual(['DiceRolled', 'Jailed']);
    const jailed = r3.events[1] as Extract<GameEvent, { type: 'Jailed' }>;
    expect(jailed).toMatchObject({ playerId: P1, reason: 'doubles' });
    const p1 = playerOf(r3.state, P1);
    expect(p1.position).toBe(10);
    expect(p1.inJail).toBe(true);
    expect(p1.jailTurns).toBe(0);
    expect(p1.cash).toBe(cashBefore);
    expect(r3.state.doublesCount).toBe(0);
    expect(r3.state.rollAgain).toBe(false);
    expect(r3.state.phase).toBe('awaiting_end_turn');
    expect(eventsOf(r3.events, 'TokenMoved')).toHaveLength(0);
  });

  it('atterraggio su Vai in prigione (30): Jailed goto, token in cella 10, nessun tiro extra', () => {
    const game = makeGame({ auction: false });
    startTurnFor(game, P1);
    setPosition(game.state, P1, 28);
    forceDice(game.state, 1, 1); // doppio 2 -> 30
    const res = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(res.events.map((e) => e.type)).toEqual(['DiceRolled', 'TokenMoved', 'Jailed']);
    const moved = res.events[1] as Extract<GameEvent, { type: 'TokenMoved' }>;
    expect(moved).toMatchObject({ from: 28, to: 30, passedGo: false, salary: 0, reason: 'dice' });
    const jailed = res.events[2] as Extract<GameEvent, { type: 'Jailed' }>;
    expect(jailed).toMatchObject({ playerId: P1, reason: 'goto' });
    const p1 = playerOf(res.state, P1);
    expect(p1.position).toBe(10);
    expect(p1.inJail).toBe(true);
    expect(p1.jailTurns).toBe(0);
    expect(res.state.doublesCount).toBe(0);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.rollAgain).toBe(false);
  });

  it('END_TURN consentito solo in awaiting_end_turn e solo al giocatore attivo', () => {
    const game = makeGame({}, 2);
    startTurnFor(game, P1);
    expectErr(game.state, P1, { type: 'END_TURN' }, game.theme, 'WRONG_PHASE');
    setActiveEnd(game.state, P1);
    expectErr(game.state, P2, { type: 'END_TURN' }, game.theme, 'NOT_YOUR_TURN');
    expectErr(game.state, P2, { type: 'ROLL_DICE' }, game.theme, 'WRONG_PHASE');
    const res = ok(game.state, P1, { type: 'END_TURN' }, game.theme);
    expect(res.state.turnNumber).toBe(2);
    expect(res.state.activePlayerId).toBe(P2);
    expect(res.state.lastRoll).toBeNull();
    expect(res.state.phase).toBe('awaiting_roll');
    expectErr(res.state, P1, { type: 'ROLL_DICE' }, game.theme, 'NOT_YOUR_TURN');
  });
});

function setActiveEnd(state: GameState, playerId: string): void {
  state.activePlayerId = playerId;
  state.phase = 'awaiting_end_turn';
  state.rollAgain = false;
  state.pendingPurchase = null;
  state.auction = null;
  state.pendingCard = null;
  state.debt = null;
}

describe('tasse, parcheggio gratuito e fallback', () => {
  it('tassa: pagamento diretto alla banca con MoneyTransferred reason tax', () => {
    const game = makeGame();
    startTurnFor(game, P1);
    setPosition(game.state, P1, 0);
    forceDice(game.state, 1, 3); // 4 -> tassa 200
    const res = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(res.events.map((e) => e.type)).toEqual(['DiceRolled', 'TokenMoved', 'MoneyTransferred']);
    const money = res.events[2] as Extract<GameEvent, { type: 'MoneyTransferred' }>;
    expect(money).toMatchObject({ from: P1, to: 'bank', amount: 200, reason: 'tax', spaceIndex: 4 });
    expect(playerOf(res.state, P1).cash).toBe(1300);
    expect(res.state.pot).toBe(0);
    expect(res.state.phase).toBe('awaiting_end_turn');
  });

  it('tassa senza fondi: DebtStarted verso banca', () => {
    const game = makeGame();
    startTurnFor(game, P1);
    setCash(game.state, P1, 100);
    setPosition(game.state, P1, 0);
    forceDice(game.state, 1, 3);
    const res = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(res.events.map((e) => e.type)).toEqual(['DiceRolled', 'TokenMoved', 'DebtStarted']);
    expect(res.events[2]).toMatchObject({ type: 'DebtStarted', debtorId: P1, creditorId: 'bank', amount: 200, reason: 'tax' });
    expect(res.state.phase).toBe('pending_debt');
    expect(res.state.debt).toEqual({ debtorId: P1, creditorId: 'bank', amount: 200, reason: 'tax', toPot: false });
    expect(playerOf(res.state, P1).cash).toBe(100);
  });

  it('freeParkingJackpot: tasse nel piatto e incasso atterrando su Parcheggio Gratuito', () => {
    const game = makeGame({ freeParkingJackpot: true });
    startTurnFor(game, P1);
    setPosition(game.state, P1, 0);
    forceDice(game.state, 1, 3); // 4 tassa 200
    const r1 = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    const m1 = r1.events[2] as Extract<GameEvent, { type: 'MoneyTransferred' }>;
    expect(m1).toMatchObject({ from: P1, to: 'pot', amount: 200, reason: 'tax' });
    expect(r1.state.pot).toBe(200);
    // nuovo turno di P1 (senza far giocare P2), il piatto resta 200
    const s = r1.state;
    startTurnFor({ ...game, state: s }, P1);
    s.activePlayerId = P1;
    s.phase = 'awaiting_roll';
    s.lastRoll = null;
    setPosition(s, P1, 16);
    forceDice(s, 1, 3); // 20 free
    const r2 = ok(s, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(r2.events.map((e) => e.type)).toEqual(['DiceRolled', 'TokenMoved', 'MoneyTransferred']);
    const m2 = r2.events[2] as Extract<GameEvent, { type: 'MoneyTransferred' }>;
    expect(m2).toMatchObject({ from: 'pot', to: P1, amount: 200, reason: 'pot' });
    expect(r2.state.pot).toBe(0);
    expect(playerOf(r2.state, P1).cash).toBe(1300 + 200);
  });

  it('senza jackpot il piatto resta vuoto e il Parcheggio non dà nulla', () => {
    const game = makeGame({ freeParkingJackpot: false });
    startTurnFor(game, P1);
    setPosition(game.state, P1, 0);
    forceDice(game.state, 1, 3);
    const r1 = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(r1.state.pot).toBe(0);
    setPosition(r1.state, P1, 16);
    forceDice(r1.state, 1, 3); // 20 free
    r1.state.phase = 'awaiting_roll';
    const r2 = ok(r1.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(r2.events.map((e) => e.type)).toEqual(['DiceRolled', 'TokenMoved']);
    expect(playerOf(r2.state, P1).cash).toBe(1300);
  });
});

describe('affitti', () => {
  function landOnStreet(game: TestGame, ownerOwnsBoth: boolean, houses = 0, ownerOtherMortgaged = false) {
    startTurnFor(game, P1);
    setPosition(game.state, P1, 0);
    setOwner(game.state, 3, P2, houses, false);
    if (ownerOwnsBoth) setOwner(game.state, 1, P2, 0, ownerOtherMortgaged);
    forceDice(game.state, 1, 2); // 3 (Via brown 2, nessun doppio)
    return ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
  }

  it('strada: affitto base senza gruppo completo', () => {
    const res = landOnStreet(makeGame(), false);
    expect(res.events.map((e) => e.type)).toEqual(['DiceRolled', 'TokenMoved', 'RentCharged', 'MoneyTransferred']);
    const rent = res.events[2] as Extract<GameEvent, { type: 'RentCharged' }>;
    expect(rent).toMatchObject({ payerId: P1, ownerId: P2, spaceIndex: 3, amount: 2, fullGroup: false });
    expect(res.events[3]).toMatchObject({ type: 'MoneyTransferred', from: P1, to: P2, amount: 2, reason: 'rent', spaceIndex: 3 });
    expect(playerOf(res.state, P1).cash).toBe(1498);
    expect(playerOf(res.state, P2).cash).toBe(1502);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.rollAgain).toBe(false);
  });

  it('strada: affitto doppio con gruppo completo anche se un’altra è ipotecata', () => {
    const res = landOnStreet(makeGame(), true, 0, false);
    const rent = res.events[2] as Extract<GameEvent, { type: 'RentCharged' }>;
    expect(rent).toMatchObject({ amount: 4, fullGroup: true });
    expect(playerOf(res.state, P1).cash).toBe(1496);
    expect(playerOf(res.state, P2).cash).toBe(1504);

    const res2 = landOnStreet(makeGame(), true, 0, true);
    const rent2 = res2.events[2] as Extract<GameEvent, { type: 'RentCharged' }>;
    expect(rent2).toMatchObject({ amount: 4, fullGroup: true });
  });

  it('strada: con edifici usa rent[houses] (1..4 case, 5 albergo)', () => {
    const res = landOnStreet(makeGame(), true, 2);
    const rent = res.events[2] as Extract<GameEvent, { type: 'RentCharged' }>;
    expect(rent).toMatchObject({ amount: 30, fullGroup: true });
    const res5 = landOnStreet(makeGame(), true, 5);
    const rent5 = res5.events[2] as Extract<GameEvent, { type: 'RentCharged' }>;
    expect(rent5).toMatchObject({ amount: 250, fullGroup: true });
  });

  it('strada ipotecata: nessun affitto', () => {
    const game = makeGame();
    startTurnFor(game, P1);
    setPosition(game.state, P1, 0);
    setOwner(game.state, 3, P2, 0, true);
    forceDice(game.state, 1, 2); // 3
    const res = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(res.events.map((e) => e.type)).toEqual(['DiceRolled', 'TokenMoved']);
    expect(playerOf(res.state, P1).cash).toBe(1500);
  });

  it('strada di proprietà del giocatore: nulla', () => {
    const game = makeGame();
    startTurnFor(game, P1);
    setPosition(game.state, P1, 0);
    setOwner(game.state, 3, P1, 0, false);
    forceDice(game.state, 1, 2); // 3
    const res = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(res.events.map((e) => e.type)).toEqual(['DiceRolled', 'TokenMoved']);
  });

  it('stazione: affitto in base al numero di stazioni possedute (anche ipotecate)', () => {
    const game = makeGame();
    startTurnFor(game, P1);
    setPosition(game.state, P1, 0);
    setOwner(game.state, 5, P2, 0, false);
    forceDice(game.state, 2, 3); // 5
    const r1 = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    const rent1 = r1.events[2] as Extract<GameEvent, { type: 'RentCharged' }>;
    expect(rent1).toMatchObject({ spaceIndex: 5, amount: 25, fullGroup: false });
    expect(playerOf(r1.state, P1).cash).toBe(1475);

    const game2 = makeGame();
    startTurnFor(game2, P1);
    setPosition(game2.state, P1, 0);
    setOwner(game2.state, 5, P2, 0, false);
    setOwner(game2.state, 15, P2, 0, true); // ipotecata ma conta
    forceDice(game2.state, 2, 3);
    const r2 = ok(game2.state, P1, { type: 'ROLL_DICE' }, game2.theme);
    const rent2 = r2.events[2] as Extract<GameEvent, { type: 'RentCharged' }>;
    expect(rent2).toMatchObject({ spaceIndex: 5, amount: 50, fullGroup: false });
    expect(playerOf(r2.state, P1).cash).toBe(1450);
  });

  it('società: moltiplicatore per numero società * totale dadi del tiro corrente', () => {
    const game = makeGame();
    startTurnFor(game, P1);
    setPosition(game.state, P1, 6);
    setOwner(game.state, 12, P2, 0, false);
    forceDice(game.state, 2, 4); // 6 -> 12
    const r1 = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(r1.events.map((e) => e.type)).toEqual(['DiceRolled', 'TokenMoved', 'RentCharged', 'MoneyTransferred']);
    const rent1 = r1.events[2] as Extract<GameEvent, { type: 'RentCharged' }>;
    expect(rent1).toMatchObject({ spaceIndex: 12, amount: 24, diceTotal: 6, multiplier: 4, fullGroup: false });
    expect(playerOf(r1.state, P1).cash).toBe(1476);

    const game2 = makeGame();
    startTurnFor(game2, P1);
    setPosition(game2.state, P1, 6);
    setOwner(game2.state, 12, P2, 0, false);
    setOwner(game2.state, 28, P2, 0, true); // ipotecata ma conta
    forceDice(game2.state, 2, 4);
    const r2 = ok(game2.state, P1, { type: 'ROLL_DICE' }, game2.theme);
    const rent2 = r2.events[2] as Extract<GameEvent, { type: 'RentCharged' }>;
    expect(rent2).toMatchObject({ amount: 60, diceTotal: 6, multiplier: 10 });
    expect(playerOf(r2.state, P1).cash).toBe(1440);
  });

  it('affitto senza fondi: RentCharged prima di DebtStarted, nessun pagamento parziale', () => {
    const game = makeGame();
    startTurnFor(game, P1);
    setCash(game.state, P1, 5);
    setPosition(game.state, P1, 6);
    setOwner(game.state, 12, P2, 0, false);
    forceDice(game.state, 2, 4); // 6 -> 12, affitto 24
    const res = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(res.events.map((e) => e.type)).toEqual(['DiceRolled', 'TokenMoved', 'RentCharged', 'DebtStarted']);
    expect(res.events[2]).toMatchObject({ type: 'RentCharged', amount: 24, multiplier: 4, diceTotal: 6 });
    expect(res.events[3]).toMatchObject({ type: 'DebtStarted', debtorId: P1, creditorId: P2, amount: 24, reason: 'rent' });
    expect(res.state.debt).toEqual({ debtorId: P1, creditorId: P2, amount: 24, reason: 'rent' });
    expect(playerOf(res.state, P1).cash).toBe(5);
    expect(playerOf(res.state, P2).cash).toBe(1500);
    expect(res.state.phase).toBe('pending_debt');
  });
});

describe('prigione', () => {
  it('PAY_JAIL_FINE: paga M50, JailRelease fine, resta awaiting_roll e poi tira normalmente', () => {
    const game = makeGame({ auction: false, freeParkingJackpot: true });
    const state = game.state;
    setActive(game, P1);
    setJail(state, P1, 1);
    const res = ok(state, P1, { type: 'PAY_JAIL_FINE' }, game.theme);
    expect(res.events.map((e) => e.type)).toEqual(['MoneyTransferred', 'JailRelease']);
    expect(res.events[0]).toMatchObject({ from: P1, to: 'pot', amount: 50, reason: 'jailFine' });
    expect(res.events[1]).toMatchObject({ playerId: P1, method: 'fine' });
    const p1 = playerOf(res.state, P1);
    expect(p1.cash).toBe(1450);
    expect(p1.inJail).toBe(false);
    expect(p1.jailTurns).toBe(0);
    expect(p1.position).toBe(10);
    expect(res.state.phase).toBe('awaiting_roll');
    expect(res.state.pot).toBe(50);

    // Ora è un giocatore libero: un doppio dà tiro extra
    forceDice(res.state, 2, 2); // 10 -> 14 (strada libera)
    const roll = ok(res.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(roll.events[0]).toMatchObject({ type: 'DiceRolled', inJail: false, doubles: true });
    expect(roll.state.doublesCount).toBe(1);
    expect(roll.state.phase).toBe('pending_purchase');
  });

  it('PAY_JAIL_FINE: errori per fondi insufficienti, non in prigione, fase e turno', () => {
    const game = makeGame({ auction: false });
    setActive(game, P1);
    expectErr(game.state, P1, { type: 'PAY_JAIL_FINE' }, game.theme, 'NOT_IN_JAIL');
    expectErr(game.state, P2, { type: 'PAY_JAIL_FINE' }, game.theme, 'NOT_YOUR_TURN');
    game.state.phase = 'awaiting_end_turn';
    expectErr(game.state, P1, { type: 'PAY_JAIL_FINE' }, game.theme, 'WRONG_PHASE');
    game.state.phase = 'awaiting_roll';
    setJail(game.state, P1);
    setCash(game.state, P1, 49);
    expectErr(game.state, P1, { type: 'PAY_JAIL_FINE' }, game.theme, 'INSUFFICIENT_FUNDS');
    expect(playerOf(game.state, P1).cash).toBe(49);
  });

  it('USE_JAIL_CARD: usa la carta, la rimette in fondo al mazzo e libera', () => {
    const game = makeGame({ auction: false });
    const state = game.state;
    setActive(game, P1);
    setJail(state, P1);
    // simula carta già pescata: rimossa dal mazzo e conteggiata
    state.decks.chance = state.decks.chance.filter((id) => id !== 'ch-13');
    playerOf(state, P1).jailCards.chance = 1;
    const res = ok(state, P1, { type: 'USE_JAIL_CARD' }, game.theme);
    expect(res.events.map((e) => e.type)).toEqual(['JailRelease']);
    expect(res.events[0]).toMatchObject({ playerId: P1, method: 'card' });
    const p1 = playerOf(res.state, P1);
    expect(p1.inJail).toBe(false);
    expect(p1.jailTurns).toBe(0);
    expect(p1.jailCards).toEqual({ chance: 0, community: 0 });
    expect(res.state.decks.chance[res.state.decks.chance.length - 1]).toBe('ch-13');
    expect(res.state.decks.chance).toHaveLength(16);
    expect(res.state.phase).toBe('awaiting_roll');
    expect(res.state.seq).toBe(res.events[0].seq);
  });

  it('USE_JAIL_CARD: sceglie chance poi community, rispetta deck indicato e segnala NO_JAIL_CARD', () => {
    const game = makeGame();
    setActive(game, P1);
    expectErr(game.state, P1, { type: 'USE_JAIL_CARD' }, game.theme, 'NOT_IN_JAIL');
    expectErr(game.state, P2, { type: 'USE_JAIL_CARD' }, game.theme, 'NOT_YOUR_TURN');
    setJail(game.state, P1);
    expectErr(game.state, P1, { type: 'USE_JAIL_CARD' }, game.theme, 'NO_JAIL_CARD');

    const state = game.state;
    state.decks.community = state.decks.community.filter((id) => id !== 'cc-06');
    playerOf(state, P1).jailCards.community = 1;
    expectErr(state, P1, { type: 'USE_JAIL_CARD', deck: 'chance' }, game.theme, 'NO_JAIL_CARD');
    const res = ok(state, P1, { type: 'USE_JAIL_CARD', deck: 'community' }, game.theme);
    expect(playerOf(res.state, P1).jailCards.community).toBe(0);
    expect(res.state.decks.community[res.state.decks.community.length - 1]).toBe('cc-06');
    expect(res.state.decks.community).toHaveLength(16);

    // senza deck indicato: chance ha priorità
    const game2 = makeGame();
    setActive(game2, P1);
    setJail(game2.state, P1);
    playerOf(game2.state, P1).jailCards = { chance: 1, community: 1 };
    const res2 = ok(game2.state, P1, { type: 'USE_JAIL_CARD' }, game2.theme);
    expect(playerOf(res2.state, P1).jailCards).toEqual({ chance: 0, community: 1 });
    expect(res2.events[0]).toMatchObject({ type: 'JailRelease', method: 'card' });
  });

  it('in prigione con doppio: esce, muove con reason jailRelease e NON ha tiro extra', () => {
    const game = makeGame({ auction: false }, 2);
    setActive(game, P1);
    setJail(game.state, P1);
    forceDice(game.state, 3, 3); // 10 -> 16 (strada arancione libera)
    const res = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(res.events.map((e) => e.type)).toEqual(['DiceRolled', 'JailRelease', 'TokenMoved', 'PropertyOffered']);
    expect(res.events[0]).toMatchObject({ type: 'DiceRolled', dice: [3, 3], total: 6, doubles: true, inJail: true });
    expect(res.events[1]).toMatchObject({ type: 'JailRelease', playerId: P1, method: 'doubles' });
    expect(res.events[2]).toMatchObject({
      type: 'TokenMoved',
      from: 10,
      to: 16,
      path: [11, 12, 13, 14, 15, 16],
      passedGo: false,
      salary: 0,
      reason: 'jailRelease',
    });
    const p1 = playerOf(res.state, P1);
    expect(p1.inJail).toBe(false);
    expect(p1.jailTurns).toBe(0);
    expect(res.state.doublesCount).toBe(0);
    expect(res.state.rollAgain).toBe(false);
    expect(res.state.phase).toBe('pending_purchase');

    // dopo il rifiuto (senza asta) il turno finisce: nessun tiro extra
    const declined = ok(res.state, P1, { type: 'DECLINE_PROPERTY' }, game.theme);
    expect(declined.state.phase).toBe('awaiting_end_turn');
    expect(declined.state.rollAgain).toBe(false);
  });

  it('in prigione: tentativi falliti incrementano jailTurns e al terzo con fondi paga e muove', () => {
    const game = makeGame({ auction: false }, 2);
    setActive(game, P1);
    setJail(game.state, P1, 0);

    forceDice(game.state, 1, 2); // 3, non doppio
    const r1 = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(r1.events.map((e) => e.type)).toEqual(['DiceRolled']);
    expect(r1.events[0]).toMatchObject({ inJail: true, doubles: false });
    expect(playerOf(r1.state, P1)).toMatchObject({ position: 10, inJail: true, jailTurns: 1 });
    expect(r1.state.phase).toBe('awaiting_end_turn');
    // termina turno: P2 è il nuovo giocatore attivo
    const e1 = ok(r1.state, P1, { type: 'END_TURN' }, game.theme);
    expect(e1.events[1]).toMatchObject({ type: 'TurnStarted', playerId: P2, inJail: false, turnNumber: 2 });
    // torna il turno a P1 (senza far giocare P2): è ancora in prigione con 1 tentativo
    const s2 = e1.state;
    setActive_forceDice(s2, P1, 2, 3); // secondo fallimento
    const r2 = ok(s2, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(r2.events.map((e) => e.type)).toEqual(['DiceRolled']);
    expect(playerOf(r2.state, P1)).toMatchObject({ position: 10, inJail: true, jailTurns: 2 });
    expect(r2.state.phase).toBe('awaiting_end_turn');

    // terzo tentativo: deve pagare 50 e muovere di 5 (-> 15, stazione libera)
    const s3 = r2.state;
    s3.phase = 'awaiting_roll';
    s3.activePlayerId = P1;
    forceDice(s3, 2, 3);
    const r3 = ok(s3, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(r3.events.map((e) => e.type)).toEqual([
      'DiceRolled',
      'MoneyTransferred',
      'JailRelease',
      'TokenMoved',
      'PropertyOffered',
    ]);
    expect(r3.events[0]).toMatchObject({ type: 'DiceRolled', inJail: true, total: 5, doubles: false });
    expect(r3.events[1]).toMatchObject({ from: P1, to: 'bank', amount: 50, reason: 'jailFine' });
    expect(r3.events[2]).toMatchObject({ type: 'JailRelease', method: 'thirdFail' });
    expect(r3.events[3]).toMatchObject({ type: 'TokenMoved', from: 10, to: 15, reason: 'jailRelease', salary: 0, passedGo: false });
    const p1 = playerOf(r3.state, P1);
    expect(p1).toMatchObject({ position: 15, inJail: false, jailTurns: 0, cash: 1450 });
    expect(r3.state.phase).toBe('pending_purchase');
    expect(r3.state.lastRoll).toMatchObject({ total: 5, doubles: false });
  });

  it('terzo tentativo senza fondi: debito con resume jailMove, poi paga, rilascia e muove', () => {
    const game = makeGame({ auction: false }, 2);
    const state = game.state;
    setActive(game, P1);
    setJail(state, P1, 2);
    setCash(state, P1, 30);
    setOwner(state, 1, P1, 0, false); // ipotecabile per 30
    forceDice(state, 4, 5); // 9 -> 19 (arancione libero)
    const r1 = ok(state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(r1.events.map((e) => e.type)).toEqual(['DiceRolled', 'DebtStarted']);
    expect(r1.state.phase).toBe('pending_debt');
    expect(r1.state.debt).toEqual({ debtorId: P1, creditorId: 'bank', amount: 50, reason: 'jailFine', toPot: false });
    expect(r1.state.resume).toEqual({ type: 'jailMove', total: 9 });
    expect(playerOf(r1.state, P1)).toMatchObject({ position: 10, inJail: true, cash: 30 });

    expectErr(r1.state, P1, { type: 'PAY_DEBT' }, game.theme, 'CANNOT_PAY');
    // raccolta fondi: ipoteca la proprietà 1 (+30)
    const mort = ok(r1.state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, game.theme);
    expect(playerOf(mort.state, P1).cash).toBe(60);
    const paid = ok(mort.state, P1, { type: 'PAY_DEBT' }, game.theme);
    expect(paid.events.map((e) => e.type)).toEqual([
      'MoneyTransferred',
      'DebtPaid',
      'JailRelease',
      'TokenMoved',
      'PropertyOffered',
    ]);
    expect(paid.events[0]).toMatchObject({ from: P1, to: 'bank', amount: 50, reason: 'jailFine' });
    expect(paid.events[1]).toMatchObject({ type: 'DebtPaid', debtorId: P1, creditorId: 'bank', amount: 50 });
    expect(paid.events[2]).toMatchObject({ type: 'JailRelease', method: 'thirdFail' });
    expect(paid.events[3]).toMatchObject({
      type: 'TokenMoved',
      from: 10,
      to: 19,
      path: [11, 12, 13, 14, 15, 16, 17, 18, 19],
      reason: 'jailRelease',
      salary: 0,
    });
    const p1 = playerOf(paid.state, P1);
    expect(p1).toMatchObject({ position: 19, inJail: false, jailTurns: 0, cash: 10 });
    expect(paid.state.debt).toBeNull();
    expect(paid.state.resume).toBeNull();
    expect(paid.state.phase).toBe('pending_purchase');
  });

  it('terzo tentativo senza fondi con freeParkingJackpot: multa nel piatto', () => {
    const game = makeGame({ auction: false, freeParkingJackpot: true }, 2);
    const state = game.state;
    setActive(game, P1);
    setJail(state, P1, 2);
    setCash(state, P1, 0);
    forceDice(state, 1, 2); // 3 -> 13 (rosa libero)
    const r1 = ok(state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(r1.state.debt).toMatchObject({ creditorId: 'bank', amount: 50, reason: 'jailFine', toPot: true });
    setCash(r1.state, P1, 50);
    const paid = ok(r1.state, P1, { type: 'PAY_DEBT' }, game.theme);
    expect(paid.events[0]).toMatchObject({ type: 'MoneyTransferred', to: 'pot', amount: 50, reason: 'jailFine' });
    expect(paid.state.pot).toBe(50);
    expect(playerOf(paid.state, P1).position).toBe(13);
  });
});

function setActive(game: TestGame, playerId: string): void {
  startTurnFor(game, playerId);
  game.state.phase = 'awaiting_roll';
}

function setActive_forceDice(state: GameState, playerId: string, d1: number, d2: number): void {
  state.activePlayerId = playerId;
  state.phase = 'awaiting_roll';
  forceDice(state, d1, d2);
}
