import type {
  CardEffect,
  GameEvent,
  GameState,
  PlayerId,
  PlayerState,
  TradeBundle,
} from '@monopoly/protocol';

/** Errore di dominio con codice stabile in MAIUSCOLO. */
export class EngineError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
  }
}

export type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** Evento senza `seq`: `emit` assegna `seq = ++state.seq`. */
export type EventInput = DistributiveOmit<GameEvent, 'seq'>;

/** Emette un evento incrementando `state.seq` e lo aggiunge a `events`. */
export function emit(state: GameState, events: GameEvent[], event: EventInput): GameEvent {
  const full = { ...event, seq: ++state.seq } as GameEvent;
  events.push(full);
  return full;
}

/** Clona in profondità via JSON: lo stato è per contratto serializzabile. */
export function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function cloneEffect(effect: CardEffect): CardEffect {
  return JSON.parse(JSON.stringify(effect)) as CardEffect;
}

export function cloneBundle(b: TradeBundle): TradeBundle {
  return { cash: b.cash, propertyIds: [...b.propertyIds], jailCards: b.jailCards };
}

export function findPlayer(state: GameState, id: PlayerId): PlayerState | undefined {
  return state.players.find((p) => p.id === id);
}

export function requirePlayer(state: GameState, id: PlayerId): PlayerState {
  const player = findPlayer(state, id);
  if (!player) throw new EngineError('NOT_YOUR_TURN', `Giocatore '${id}' non trovato`);
  return player;
}

export function activePlayer(state: GameState): PlayerState {
  const player = findPlayer(state, state.activePlayerId);
  if (!player) throw new EngineError('INVALID_COMMAND', 'Giocatore attivo non trovato');
  return player;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
