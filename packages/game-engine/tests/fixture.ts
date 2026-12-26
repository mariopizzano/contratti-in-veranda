import { expect } from 'vitest';
import {
  DEFAULT_ROOM_OPTIONS,
  PLAYER_COLORS,
  TOKEN_IDS,
} from '@monopoly/protocol';
import type {
  CardEffect,
  ColorGroupId,
  GameCard,
  GameCommand,
  GameEvent,
  GameState,
  RoomOptions,
  StreetDeed,
  Theme,
  ThemeSpace,
} from '@monopoly/protocol';
import { createGame, applyCommand, type CommandOk, type NewGamePlayer } from '../src/index';
import { nextDie } from '../src/rng';

export const P1 = 'p1';
export const P2 = 'p2';
export const P3 = 'p3';
export const P4 = 'p4';

const GROUPS: { id: ColorGroupId; name: string; color: string; textColor: string; size: number }[] = [
  { id: 'brown', name: 'Marroni', color: '#8b4513', textColor: '#fff', size: 2 },
  { id: 'lightblue', name: 'Azzurri', color: '#87ceeb', textColor: '#000', size: 3 },
  { id: 'pink', name: 'Rosa', color: '#ff69b4', textColor: '#000', size: 3 },
  { id: 'orange', name: 'Arancioni', color: '#ffa500', textColor: '#000', size: 3 },
  { id: 'red', name: 'Rossi', color: '#e53935', textColor: '#fff', size: 3 },
  { id: 'yellow', name: 'Gialli', color: '#fdd835', textColor: '#000', size: 3 },
  { id: 'green', name: 'Verdi', color: '#43a047', textColor: '#fff', size: 3 },
  { id: 'darkblue', name: 'Blu', color: '#1e3a8a', textColor: '#fff', size: 2 },
];

const STREET_DEFS: Record<string, { price: number; houseCost: number; mortgage: number; rent: StreetDeed['rent'] }> = {
  brown: { price: 60, houseCost: 50, mortgage: 30, rent: [2, 10, 30, 90, 160, 250] },
  lightblue: { price: 100, houseCost: 50, mortgage: 50, rent: [6, 30, 90, 270, 400, 550] },
  pink: { price: 140, houseCost: 100, mortgage: 70, rent: [10, 50, 150, 450, 625, 750] },
  orange: { price: 180, houseCost: 100, mortgage: 90, rent: [14, 70, 200, 550, 750, 950] },
  red: { price: 220, houseCost: 150, mortgage: 110, rent: [18, 90, 250, 700, 875, 1050] },
  yellow: { price: 260, houseCost: 150, mortgage: 130, rent: [22, 110, 330, 800, 975, 1150] },
  green: { price: 300, houseCost: 200, mortgage: 150, rent: [26, 130, 390, 900, 1100, 1275] },
  darkblue: { price: 400, houseCost: 200, mortgage: 200, rent: [50, 200, 600, 1400, 1700, 2000] },
};

const STREET_INDEX_GROUPS: Record<number, ColorGroupId> = {
  1: 'brown',
  3: 'brown',
  6: 'lightblue',
  8: 'lightblue',
  9: 'lightblue',
  11: 'pink',
  13: 'pink',
  14: 'pink',
  16: 'orange',
  18: 'orange',
  19: 'orange',
  21: 'red',
  23: 'red',
  24: 'red',
  26: 'yellow',
  27: 'yellow',
  29: 'yellow',
  31: 'green',
  32: 'green',
  34: 'green',
  37: 'darkblue',
  39: 'darkblue',
};

function streetSpace(index: number, group: ColorGroupId, n: number): ThemeSpace {
  const def = STREET_DEFS[group];
  return {
    index,
    type: 'street',
    name: `Via ${group} ${n}`,
    shortName: `Via ${group} ${n}`,
    group,
    deed: {
      kind: 'street',
      price: def.price,
      rent: [...def.rent] as StreetDeed['rent'],
      houseCost: def.houseCost,
      mortgage: def.mortgage,
    },
  };
}

function stationSpace(index: number, name: string): ThemeSpace {
  return {
    index,
    type: 'station',
    name,
    deed: { kind: 'station', price: 200, rent: [25, 50, 100, 200], mortgage: 100 },
  };
}

function utilitySpace(index: number, name: string): ThemeSpace {
  return {
    index,
    type: 'utility',
    name,
    deed: { kind: 'utility', price: 150, multipliers: [4, 10], mortgage: 75 },
  };
}

function buildSpaces(): ThemeSpace[] {
  const spaces: ThemeSpace[] = [];
  const groupCounters: Record<string, number> = {};
  for (let i = 0; i < 40; i++) {
    const group = STREET_INDEX_GROUPS[i];
    if (group) {
      groupCounters[group] = (groupCounters[group] ?? 0) + 1;
      spaces.push(streetSpace(i, group, groupCounters[group]));
      continue;
    }
    switch (i) {
      case 0:
        spaces.push({ index: i, type: 'go', name: 'VIA' });
        break;
      case 2:
        spaces.push({ index: i, type: 'community', name: 'Imprevisti', deck: 'community' });
        break;
      case 4:
        spaces.push({ index: i, type: 'tax', name: 'Tassa patrimoniale', taxAmount: 200 });
        break;
      case 5:
        spaces.push(stationSpace(i, 'Stazione Nord'));
        break;
      case 7:
        spaces.push({ index: i, type: 'chance', name: 'Probabilità', deck: 'chance' });
        break;
      case 10:
        spaces.push({ index: i, type: 'jail', name: 'In prigione' });
        break;
      case 12:
        spaces.push(utilitySpace(i, 'Società Elettrica'));
        break;
      case 15:
        spaces.push(stationSpace(i, 'Stazione Est'));
        break;
      case 17:
        spaces.push({ index: i, type: 'community', name: 'Imprevisti', deck: 'community' });
        break;
      case 20:
        spaces.push({ index: i, type: 'free', name: 'Parcheggio gratuito' });
        break;
      case 22:
        spaces.push({ index: i, type: 'chance', name: 'Probabilità', deck: 'chance' });
        break;
      case 25:
        spaces.push(stationSpace(i, 'Stazione Sud'));
        break;
      case 28:
        spaces.push(utilitySpace(i, 'Società Acqua'));
        break;
      case 30:
        spaces.push({ index: i, type: 'gotojail', name: 'Vai in prigione' });
        break;
      case 33:
        spaces.push({ index: i, type: 'community', name: 'Imprevisti', deck: 'community' });
        break;
      case 35:
        spaces.push(stationSpace(i, 'Stazione Ovest'));
        break;
      case 36:
        spaces.push({ index: i, type: 'chance', name: 'Probabilità', deck: 'chance' });
        break;
      case 38:
        spaces.push({ index: i, type: 'tax', name: 'Tassa di lusso', taxAmount: 100 });
        break;
      default:
        throw new Error(`unexpected space ${i}`);
    }
  }
  return spaces;
}

function chanceCard(id: string, effect: CardEffect, text = `Carta ${id}`): GameCard {
  return { id, deck: 'chance', text, effect };
}

function communityCard(id: string, effect: CardEffect, text = `Carta ${id}`): GameCard {
  return { id, deck: 'community', text, effect };
}

function buildCards(): { chance: GameCard[]; community: GameCard[] } {
  const chance: GameCard[] = [
    chanceCard('ch-01', { type: 'advance', to: 39 }),
    chanceCard('ch-02', { type: 'advance', to: 0 }),
    chanceCard('ch-03', { type: 'advance', to: 5, collectGo: false }),
    chanceCard('ch-04', { type: 'advanceNearest', kind: 'station', rentMultiplier: 2 }),
    chanceCard('ch-05', { type: 'advanceNearest', kind: 'utility', rentMultiplier: 10 }),
    chanceCard('ch-06', { type: 'goBack', steps: 3 }),
    chanceCard('ch-07', { type: 'goToJail' }),
    chanceCard('ch-08', { type: 'collect', amount: 50 }),
    chanceCard('ch-09', { type: 'pay', amount: 15 }),
    chanceCard('ch-10', { type: 'collectEach', amount: 10 }),
    chanceCard('ch-11', { type: 'payEach', amount: 20 }),
    chanceCard('ch-12', { type: 'repairs', perHouse: 25, perHotel: 100 }),
    chanceCard('ch-13', { type: 'jailFree' }),
    chanceCard('ch-14', { type: 'advance', to: 10 }),
    chanceCard('ch-15', { type: 'advance', to: 12 }),
    chanceCard('ch-16', { type: 'collect', amount: 100 }),
  ];
  const community: GameCard[] = [
    communityCard('cc-01', { type: 'advance', to: 0 }),
    communityCard('cc-02', { type: 'advance', to: 20 }),
    communityCard('cc-03', { type: 'collect', amount: 200 }),
    communityCard('cc-04', { type: 'pay', amount: 50 }),
    communityCard('cc-05', { type: 'goToJail' }),
    communityCard('cc-06', { type: 'jailFree' }),
    communityCard('cc-07', { type: 'collectEach', amount: 50 }),
    communityCard('cc-08', { type: 'payEach', amount: 50 }),
    communityCard('cc-09', { type: 'repairs', perHouse: 40, perHotel: 115 }),
    communityCard('cc-10', { type: 'advanceNearest', kind: 'station', rentMultiplier: 2 }),
    communityCard('cc-11', { type: 'advanceNearest', kind: 'utility', rentMultiplier: 10 }),
    communityCard('cc-12', { type: 'goBack', steps: 3 }),
    communityCard('cc-13', { type: 'advance', to: 30 }),
    communityCard('cc-14', { type: 'advance', to: 5, collectGo: false }),
    communityCard('cc-15', { type: 'collect', amount: 25 }),
    communityCard('cc-16', { type: 'pay', amount: 100 }),
  ];
  return { chance, community };
}

/** Tema sintetico valido (disposizione classica, valori fittizi ma coerenti). */
export function makeTheme(): Theme {
  const groups = {} as Theme['groups'];
  for (const g of GROUPS) {
    groups[g.id] = { id: g.id, name: g.name, color: g.color, textColor: g.textColor };
  }
  return {
    id: 'classic',
    name: 'Tema di Test',
    subtitle: 'Fixture',
    spaces: buildSpaces(),
    cards: buildCards(),
    groups,
    tokens: TOKEN_IDS.map((id) => ({ id, name: `Pedina ${id}` })),
    banknotes: [1, 5, 10, 20, 50, 100, 500].map((value) => ({
      value,
      color: '#88aa88',
      accent: '#113311',
    })),
    labels: {
      currency: '€',
      go: 'VIA!',
      jail: 'In prigione!',
      justVisiting: 'In visita',
      freeParking: 'Parcheggio gratuito',
      goToJail: 'Vai in prigione!',
      chance: 'Probabilità',
      communityChest: 'Imprevisti',
      incomeTax: 'Tassa patrimoniale',
      luxuryTax: 'Tassa di lusso',
      station: 'Stazione',
      utility: 'Società',
      salary: 'Stipendio',
    },
    art: {
      palette: { board: '#d9e5d6', tile: '#eef3eb', ink: '#16231c', accent: '#c62828', ribbon: '#c62828' },
      centerTitle: 'MONOPOLY TEST',
      cardBackMark: 'TEST',
      disclaimer:
        'Progetto fan privato non commerciale, non affiliato né sponsorizzato da Hasbro. MONOPOLY è un marchio registrato di Hasbro.',
    },
  };
}

export function makeOptions(overrides: Partial<RoomOptions> = {}): RoomOptions {
  return { ...DEFAULT_ROOM_OPTIONS, themeId: 'classic', ...overrides };
}

export function makePlayers(count: number): NewGamePlayer[] {
  const ids = [P1, P2, P3, P4, 'p5', 'p6', 'p7', 'p8'];
  return Array.from({ length: count }, (_, i) => ({
    id: ids[i],
    name: `Giocatore ${i + 1}`,
    tokenId: TOKEN_IDS[i],
    color: PLAYER_COLORS[i],
  }));
}

export interface TestGame {
  state: GameState;
  events: GameEvent[];
  theme: Theme;
  options: RoomOptions;
}

export function makeGame(
  options: Partial<RoomOptions> = {},
  playerCount = 2,
  seed = 'seed-test',
  theme: Theme = makeTheme(),
): TestGame {
  const opts = makeOptions(options);
  const { state, events } = createGame({
    gameId: 'game-test',
    theme,
    options: opts,
    players: makePlayers(playerCount),
    seed,
  });
  return { state, events, theme, options: opts };
}

export function ok(state: GameState, playerId: string, command: GameCommand, theme: Theme): CommandOk {
  const result = applyCommand(state, playerId, command, theme);
  if (!result.ok) {
    throw new Error(`Comando ${command.type} fallito: ${result.code} - ${result.message}`);
  }
  return result;
}

export function expectErr(
  state: GameState,
  playerId: string,
  command: GameCommand,
  theme: Theme,
  code?: string,
): { code: string; message: string } {
  const result = applyCommand(state, playerId, command, theme);
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected error');
  if (code !== undefined) expect(result.code).toBe(code);
  return { code: result.code, message: result.message };
}

/** Trova uno stato del PRNG che produce i dadi richiesti come prossimi due tiri. */
export function forceDice(state: GameState, d1: number, d2: number): GameState {
  for (let s = 0; s < 2_000_000; s++) {
    const a = nextDie(s >>> 0);
    const b = nextDie(a.state);
    if (a.die === d1 && b.die === d2) {
      state.rngState = s >>> 0;
      return state;
    }
  }
  throw new Error(`impossibile trovare uno stato PRNG per i dadi ${d1},${d2}`);
}

export function setActive(state: GameState, playerId: string): void {
  state.activePlayerId = playerId;
}

export function setPosition(state: GameState, playerId: string, position: number): void {
  const p = state.players.find((x) => x.id === playerId)!;
  p.position = position;
}

export function setCash(state: GameState, playerId: string, cash: number): void {
  const p = state.players.find((x) => x.id === playerId)!;
  p.cash = cash;
}

export function setOwner(
  state: GameState,
  spaceIndex: number,
  ownerId: string | null,
  houses = 0,
  mortgaged = false,
): void {
  state.properties[spaceIndex] = { owner: ownerId, houses, mortgaged };
}

export function setJail(state: GameState, playerId: string, jailTurns = 0): void {
  const p = state.players.find((x) => x.id === playerId)!;
  p.position = 10;
  p.inJail = true;
  p.jailTurns = jailTurns;
  state.doublesCount = 0;
}

export function setNextCard(state: GameState, deck: 'chance' | 'community', cardId: string): void {
  const list = state.decks[deck];
  const idx = list.indexOf(cardId);
  if (idx >= 0) list.splice(idx, 1);
  list.unshift(cardId);
}

export function advanceToPhase(game: TestGame, playerId: string, command: GameCommand): CommandOk {
  const res = ok(game.state, playerId, command, game.theme);
  game.state = res.state;
  game.events = res.events;
  return res;
}

/** Imposta il turno su playerId in fase awaiting_roll pronta per un tiro. */
export function startTurnFor(game: TestGame, playerId: string): void {
  const p = game.state.players.find((x) => x.id === playerId)!;
  game.state.activePlayerId = playerId;
  game.state.phase = 'awaiting_roll';
  game.state.rollAgain = false;
  game.state.doublesCount = 0;
  game.state.lastRoll = null;
  game.state.pendingPurchase = null;
  game.state.auction = null;
  game.state.pendingCard = null;
  game.state.debt = null;
  game.state.resume = null;
  game.state.debtQueue = [];
  p.inJail = false;
  p.jailTurns = 0;
}

export function playerOf(state: GameState, id: string) {
  const p = state.players.find((x) => x.id === id);
  if (!p) throw new Error(`player ${id} not found`);
  return p;
}

export function eventTypes(events: GameEvent[]): string[] {
  return events.map((e) => e.type);
}

export function cardOf(theme: Theme, deck: 'chance' | 'community', id: string): GameCard {
  const card = theme.cards[deck].find((c) => c.id === id);
  if (!card) throw new Error(`card ${id} not found`);
  return card;
}
