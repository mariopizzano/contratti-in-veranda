import { expect } from 'vitest';
import {
  DEFAULT_ROOM_OPTIONS,
  PLAYER_COLORS,
  TOKEN_IDS,
  type DeckId,
  type GameCommand,
  type GameEvent,
  type GameEventType,
  type GameState,
  type GameView,
  type MoneyParty,
  type MoneyReason,
  type MoneyTransferredEvent,
  type PlayerId,
  type PlayerState,
  type PropertyState,
  type RoomOptions,
  type Theme,
} from '@monopoly/protocol';
import {
  applyCommand,
  createGame,
  type CommandErr,
  type CommandOk,
  type CommandResult,
  type NewGamePlayer,
} from '@monopoly/game-engine';
import { fixtureTheme } from './fixture-theme';

export { CARD, fixtureTheme } from './fixture-theme';
export type { NewGamePlayer } from '@monopoly/game-engine';

export const THEME: Theme = fixtureTheme;

/* -------------------------------------------------------------------------- */
/*                              Creazione partita                             */
/* -------------------------------------------------------------------------- */

export function clone<T>(value: T): T {
  return structuredClone(value);
}

export function options(overrides: Partial<RoomOptions> = {}): RoomOptions {
  return { ...DEFAULT_ROOM_OPTIONS, ...overrides };
}

export function makePlayers(count: number): NewGamePlayer[] {
  if (!Number.isInteger(count) || count < 1 || count > 8) {
    throw new Error(`Numero giocatori non valido: ${count}`);
  }
  return Array.from({ length: count }, (_, i) => ({
    id: `p${i + 1}`,
    name: `Giocatore ${i + 1}`,
    tokenId: TOKEN_IDS[i],
    color: PLAYER_COLORS[i],
  }));
}

export interface StartGameOptions {
  players?: number | NewGamePlayer[];
  options?: Partial<RoomOptions>;
  seed?: string;
  gameId?: string;
  theme?: Theme;
}

/** Crea una partita con il tema fixture e opzioni di default sovrascrivibili. */
export function startGame(opts: StartGameOptions = {}): { state: GameState; events: GameEvent[] } {
  const playerList =
    typeof opts.players === 'number' ? makePlayers(opts.players) : opts.players ?? makePlayers(2);
  return createGame({
    gameId: opts.gameId ?? 'game-test',
    theme: opts.theme ?? THEME,
    options: options(opts.options),
    players: playerList,
    seed: opts.seed ?? 'seed-test',
  });
}

/* -------------------------------------------------------------------------- */
/*                         Accesso e mutazioni (setup)                        */
/* -------------------------------------------------------------------------- */

export function getPlayer(state: GameState, playerId: PlayerId): PlayerState {
  const found = state.players.find((p) => p.id === playerId);
  if (!found) throw new Error(`Giocatore ${playerId} non trovato`);
  return found;
}

export function activePlayer(state: GameState): PlayerState {
  return getPlayer(state, state.activePlayerId);
}

export function cashOf(state: GameState, playerId: PlayerId): number {
  return getPlayer(state, playerId).cash;
}

export function totalCash(state: GameState): number {
  return state.players.reduce((sum, p) => sum + p.cash, 0);
}

/** Clona lo stato e applica una mutazione arbitraria (solo per setup white-box). */
export function patchState(state: GameState, mutate: (draft: GameState) => void): GameState {
  const draft = clone(state);
  mutate(draft);
  return draft;
}

export function setPlayer(
  state: GameState,
  playerId: PlayerId,
  changes: Partial<PlayerState>,
): GameState {
  return patchState(state, (draft) => {
    Object.assign(getPlayer(draft, playerId), changes);
  });
}

export function setCash(state: GameState, playerId: PlayerId, cash: number): GameState {
  return setPlayer(state, playerId, { cash });
}

export function placeOn(
  state: GameState,
  playerId: PlayerId,
  position: number,
  extra: Partial<PlayerState> = {},
): GameState {
  return setPlayer(state, playerId, { position, ...extra });
}

export function sendToJail(state: GameState, playerId: PlayerId, jailTurns = 0): GameState {
  return setPlayer(state, playerId, { position: 10, inJail: true, jailTurns });
}

export function setProperty(
  state: GameState,
  spaceIndex: number,
  changes: Partial<PropertyState>,
): GameState {
  return patchState(state, (draft) => {
    const prop = draft.properties[spaceIndex];
    if (!prop) throw new Error(`Proprietà ${spaceIndex} inesistente nello stato`);
    draft.properties[spaceIndex] = { ...prop, ...changes };
  });
}

/** Assegna una o più proprietà a un giocatore (case 0, non ipotecata di default). */
export function own(
  state: GameState,
  playerId: PlayerId,
  spaceIndexes: number | number[],
  changes: Partial<PropertyState> = {},
): GameState {
  const list = Array.isArray(spaceIndexes) ? spaceIndexes : [spaceIndexes];
  return patchState(state, (draft) => {
    for (const idx of list) {
      const prop = draft.properties[idx];
      if (!prop) throw new Error(`Proprietà ${idx} inesistente nello stato`);
      draft.properties[idx] = { owner: playerId, houses: 0, mortgaged: false, ...changes };
    }
  });
}

export function setBuildings(
  state: GameState,
  buildings: Partial<{ houses: number; hotels: number }>,
): GameState {
  return patchState(state, (draft) => {
    draft.buildings = { ...draft.buildings, ...buildings };
  });
}

export function deckOfCard(cardId: string): DeckId {
  const all = [...fixtureTheme.cards.chance, ...fixtureTheme.cards.community];
  const found = all.find((c) => c.id === cardId);
  if (found) return found.deck;
  if (cardId.startsWith('cc-')) return 'community';
  if (cardId.startsWith('ch-')) return 'chance';
  throw new Error(`Carta sconosciuta: ${cardId}`);
}

/** Mette le carte indicate in cima al rispettivo mazzo (la prima è la prossima pescata). */
export function putCardsOnTop(state: GameState, cardIds: string[]): GameState {
  return patchState(state, (draft) => {
    const requested: Record<DeckId, string[]> = { chance: [], community: [] };
    for (const id of cardIds) requested[deckOfCard(id)].push(id);
    for (const deck of ['chance', 'community'] as DeckId[]) {
      const wanted = requested[deck];
      if (wanted.length === 0) continue;
      draft.decks[deck] = [...wanted, ...draft.decks[deck].filter((id) => !wanted.includes(id))];
    }
  });
}

export function putCardOnTop(state: GameState, cardId: string): GameState {
  return putCardsOnTop(state, [cardId]);
}

export function setDeck(state: GameState, deck: DeckId, cardIds: string[]): GameState {
  return patchState(state, (draft) => {
    draft.decks[deck] = [...cardIds];
  });
}

export function removeCardFromDeck(state: GameState, cardId: string): GameState {
  return patchState(state, (draft) => {
    const deck = deckOfCard(cardId);
    draft.decks[deck] = draft.decks[deck].filter((id) => id !== cardId);
  });
}

export function setPhase(
  state: GameState,
  phase: GameState['phase'],
  extra: Partial<GameState> = {},
): GameState {
  return patchState(state, (draft) => {
    draft.phase = phase;
    Object.assign(draft, extra);
  });
}

/* -------------------------------------------------------------------------- */
/*                            Esecuzione comandi                              */
/* -------------------------------------------------------------------------- */

function assertOkIntegrity(before: GameState, res: CommandOk): void {
  let expectedSeq = before.seq;
  for (const event of res.events) {
    expectedSeq += 1;
    expect(event.seq, `seq dell'evento ${event.type}`).toBe(expectedSeq);
  }
  expect(res.state.seq, "state.seq deve essere il seq dell'ultimo evento").toBe(expectedSeq);
}

export function applyRaw(
  state: GameState,
  playerId: PlayerId,
  command: GameCommand,
  theme: Theme = THEME,
): CommandResult {
  return applyCommand(state, playerId, command, theme);
}

/** Esegue un comando che deve riuscire; verifica purezza, seq e restituisce il risultato. */
export function ok(
  state: GameState,
  playerId: PlayerId,
  command: GameCommand,
  theme: Theme = THEME,
): CommandOk {
  const snapshot = clone(state);
  const res = applyCommand(state, playerId, command, theme);
  if (!res.ok) {
    throw new Error(`Comando ${command.type} di ${playerId} rifiutato: ${res.code} — ${res.message}`);
  }
  expect(state, `applyCommand non deve mutare lo stato di input (${command.type})`).toEqual(snapshot);
  assertOkIntegrity(state, res);
  return res;
}

/** Esegue un comando che deve fallire con il codice esatto; verifica purezza e messaggio. */
export function err(
  state: GameState,
  playerId: PlayerId,
  command: GameCommand,
  code: string,
  theme: Theme = THEME,
): CommandErr {
  const snapshot = clone(state);
  const res = applyCommand(state, playerId, command, theme);
  if (res.ok) {
    throw new Error(`Atteso errore ${code} per ${command.type} di ${playerId}, ma il comando è riuscito`);
  }
  expect(res.code, `codice errore per ${command.type} di ${playerId}`).toBe(code);
  expect(typeof res.message).toBe('string');
  expect(res.message.length).toBeGreaterThan(0);
  expect(state, `applyCommand non deve mutare lo stato in errore (${command.type})`).toEqual(
    snapshot,
  );
  return res;
}

/** Come `err`, ma accetta un insieme di codici (per punti non fissati dal contratto). */
export function errOneOf(
  state: GameState,
  playerId: PlayerId,
  command: GameCommand,
  codes: string[],
  theme: Theme = THEME,
): CommandErr {
  const snapshot = clone(state);
  const res = applyCommand(state, playerId, command, theme);
  if (res.ok) {
    throw new Error(
      `Atteso errore (${codes.join(' | ')}) per ${command.type} di ${playerId}, ma è riuscito`,
    );
  }
  expect(codes, `codice errore per ${command.type} di ${playerId}: ${res.code}`).toContain(
    res.code,
  );
  expect(typeof res.message).toBe('string');
  expect(res.message.length).toBeGreaterThan(0);
  expect(state).toEqual(snapshot);
  return res;
}

export function endTurn(state: GameState, theme: Theme = THEME): CommandOk {
  return ok(state, state.activePlayerId, { type: 'END_TURN' }, theme);
}

/**
 * Esegue ROLL_DICE forzando un risultato dei dadi.
 * Cerca un valore di `rngState` (unico stato casuale del motore) per cui il
 * motore, interrogato black-box con applyCommand su una copia, produce i dadi
 * richiesti. Non muta lo stato passato.
 */
export function roll(
  state: GameState,
  dice: [number, number],
  playerId: PlayerId = state.activePlayerId,
  theme: Theme = THEME,
): CommandOk {
  if (state.phase !== 'awaiting_roll') {
    throw new Error(`roll() richiede fase awaiting_roll, trovata ${state.phase}`);
  }
  if (playerId !== state.activePlayerId) {
    throw new Error(
      `roll() richiede il giocatore attivo ${state.activePlayerId}, ricevuto ${playerId}`,
    );
  }
  if (dice[0] < 1 || dice[0] > 6 || dice[1] < 1 || dice[1] > 6) {
    throw new Error(`Dadi non validi: ${dice.join(',')}`);
  }
  for (let candidate = 1; candidate <= 10000; candidate++) {
    const probe = clone(state);
    probe.rngState = candidate;
    const res = applyCommand(probe, playerId, { type: 'ROLL_DICE' }, theme);
    if (!res.ok) continue;
    const rolled = res.events.find((e) => e.type === 'DiceRolled');
    if (
      rolled &&
      rolled.type === 'DiceRolled' &&
      rolled.dice[0] === dice[0] &&
      rolled.dice[1] === dice[1]
    ) {
      assertOkIntegrity(state, res);
      return res;
    }
  }
  throw new Error(
    `Impossibile forzare il tiro ${dice.join(',')} per ${playerId} (fase ${state.phase})`,
  );
}

/* -------------------------------------------------------------------------- */
/*                             Utility su eventi e viste                      */
/* -------------------------------------------------------------------------- */

export function eventsOfType<T extends GameEventType>(
  events: GameEvent[],
  type: T,
): Extract<GameEvent, { type: T }>[] {
  return events.filter((e): e is Extract<GameEvent, { type: T }> => e.type === type);
}

export function onlyEvent<T extends GameEventType>(
  events: GameEvent[],
  type: T,
): Extract<GameEvent, { type: T }> {
  const matching = eventsOfType(events, type);
  expect(matching.length, `numero di eventi ${type}`).toBe(1);
  return matching[0]!;
}

export function hasEvent(events: GameEvent[], type: GameEventType): boolean {
  return events.some((e) => e.type === type);
}

export function eventTypes(events: GameEvent[]): GameEventType[] {
  return events.map((e) => e.type);
}

export interface ExpectedMoney {
  from?: MoneyParty;
  to?: MoneyParty;
  amount?: number;
  reason?: MoneyReason;
  spaceIndex?: number;
}

export function moneyEvents(
  events: GameEvent[],
  expected: ExpectedMoney = {},
): MoneyTransferredEvent[] {
  return eventsOfType(events, 'MoneyTransferred').filter(
    (e) =>
      (expected.from === undefined || e.from === expected.from) &&
      (expected.to === undefined || e.to === expected.to) &&
      (expected.amount === undefined || e.amount === expected.amount) &&
      (expected.reason === undefined || e.reason === expected.reason) &&
      (expected.spaceIndex === undefined || e.spaceIndex === expected.spaceIndex),
  );
}

export function expectMoney(events: GameEvent[], expected: ExpectedMoney = {}): MoneyTransferredEvent {
  const matches = moneyEvents(events, expected);
  expect(
    matches.length,
    `MoneyTransferred atteso ${JSON.stringify(expected)}; trovati: ${JSON.stringify(
      eventsOfType(events, 'MoneyTransferred'),
    )}`,
  ).toBeGreaterThan(0);
  return matches[0]!;
}

export const FORBIDDEN_VIEW_KEYS = ['decks', 'rngState', 'resume', 'debtQueue', 'nextTradeSeq'] as const;

/** Verifica che una GameView non contenga campi interni/segreti. */
export function assertCleanView(view: GameView): void {
  for (const key of FORBIDDEN_VIEW_KEYS) {
    expect(
      Object.prototype.hasOwnProperty.call(view, key),
      `GameView non deve contenere "${key}"`,
    ).toBe(false);
  }
}

/** Cerca ricorsivamente una chiave in un oggetto (per verifiche di privacy). */
export function hasKeyDeep(value: unknown, key: string): boolean {
  if (Array.isArray(value)) return value.some((v) => hasKeyDeep(v, key));
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === key) return true;
      if (hasKeyDeep(v, key)) return true;
    }
  }
  return false;
}
