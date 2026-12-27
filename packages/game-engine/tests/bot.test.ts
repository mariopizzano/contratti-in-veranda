import { describe, expect, it } from 'vitest';
import type { GameState, PlayerId } from '@monopoly/protocol';
import { applyCommand, chooseBotCommand, createGame } from '../src/index';
import { P1, P2, P3, forceDice, makeGame, makeOptions, makePlayers, makeTheme, ok, playerOf, setCash, setOwner, setPosition, startTurnFor } from './fixture';

const theme = makeTheme();

function play(seed: string, players: number, options = {}, maxSteps = 6000) {
  let { state } = createGame({ gameId: seed, theme, options: makeOptions(options), players: makePlayers(players), seed });
  const proposedAt = new Map<PlayerId, number>();
  let trades = 0;
  let houses = 0;
  let steps = 0;
  for (; steps < maxSteps && state.phase !== 'game_over'; steps++) {
    let moved = false;
    for (const p of state.players) {
      const command = chooseBotCommand(state, p.id, theme, { canPropose: proposedAt.get(p.id) !== state.turnNumber });
      if (!command) continue;
      const res = applyCommand(state, p.id, command, theme);
      if (!res.ok) throw new Error(`${command.type}: ${res.message}`);
      if (command.type === 'PROPOSE_TRADE') proposedAt.set(p.id, state.turnNumber);
      if (res.events.some((e) => e.type === 'TradeAccepted')) trades += 1;
      if (res.events.some((e) => e.type === 'BuildingBuilt')) houses += 1;
      state = res.state;
      moved = true;
      break;
    }
    if (!moved) throw new Error(`nessun bot si muove in ${state.phase}`);
  }
  return { state, trades, houses, steps };
}

describe('bot', () => {
  it('partite di soli bot: nessun blocco, costruiscono, scambiano e qualcuno vince', () => {
    let houses = 0;
    let trades = 0;
    let finished = 0;
    for (let g = 0; g < 20; g++) {
      const res = play(`bot-${g}`, 2 + (g % 4));
      houses += res.houses;
      trades += res.trades;
      if (res.state.phase === 'game_over') finished += 1;
    }
    expect(houses).toBeGreaterThan(50);
    expect(trades).toBeGreaterThan(0);
    expect(finished).toBeGreaterThan(12);
  }, 60_000);

  it('non tocca a lui: nessuna mossa', () => {
    const game = makeGame();
    startTurnFor(game, P1);
    expect(chooseBotCommand(game.state, P2, game.theme)).toBeNull();
  });

  it('rifiuta di regalare un monopolio, accetta un affare', () => {
    const game = makeGame();
    startTurnFor(game, P1);
    setOwner(game.state, 37, P1);
    setOwner(game.state, 39, P2);
    const offer = (cash: number) =>
      ok(game.state, P1, {
        type: 'PROPOSE_TRADE', toPlayerId: P2,
        give: { cash, propertyIds: [], jailCards: 0 }, receive: { cash: 0, propertyIds: [39], jailCards: 0 },
      }, game.theme).state;
    expect(chooseBotCommand(offer(450), P2, game.theme)).toMatchObject({ type: 'RESPOND_TRADE', accept: false });
    expect(chooseBotCommand(offer(1000), P2, game.theme)).toMatchObject({ type: 'RESPOND_TRADE', accept: true });
  });

  it('in debito prima ipoteca, e fallisce solo se non ha altro', () => {
    const game = makeGame();
    startTurnFor(game, P1);
    setCash(game.state, P1, 5);
    setPosition(game.state, P1, 6);
    setOwner(game.state, 12, P2);
    setOwner(game.state, 1, P1);
    forceDice(game.state, 2, 4);
    const debt = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme).state;
    expect(chooseBotCommand(debt, P1, game.theme)).toEqual({ type: 'MORTGAGE_PROPERTY', spaceIndex: 1 });
    setOwner(debt, 1, P3);
    expect(chooseBotCommand(debt, P1, game.theme)).toEqual({ type: 'DECLARE_BANKRUPTCY' });
  });
});

describe('statistiche di fine partita', () => {
  it('statistiche: un campione per turno, affitti e affitto più caro', () => {
    const { state } = play('bot-0', 2);
    expect(state.phase).toBe('game_over');
    const { worth, rent, topRent } = state.stats!;
    expect(worth.length).toBeLessThanOrEqual(201);
    expect(worth.at(-1)!.values).toHaveLength(2);
    expect(Math.max(...Object.values(rent))).toBeGreaterThanOrEqual(topRent!.amount);
  });
});
