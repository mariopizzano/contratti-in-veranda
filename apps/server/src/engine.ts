import {
  applyCommand,
  chooseBotCommand,
  createGame,
  filterEventsForViewer,
  forceBankruptcy,
  grantMonopoly,
  netWorth,
  startFinalTurn,
  withdrawPlayer,
  viewFor,
  type CommandResult,
  type CreateGameInput,
} from '@monopoly/game-engine';
import type {
  ColorGroupId,
  GameCommand,
  GameEvent,
  GameState,
  GameView,
  PlayerId,
  Theme,
} from '@monopoly/protocol';

/**
 * Superficie del motore di gioco usata dal server (contratto architecture.md §2).
 * Iniettabile per i test; in produzione è il modulo reale `@monopoly/game-engine`.
 */
export interface GameEngineApi {
  createGame(input: CreateGameInput): { state: GameState; events: GameEvent[] };
  applyCommand(state: GameState, playerId: PlayerId, command: GameCommand, theme: Theme): CommandResult;
  /** Strumento amministrativo opzionale (console/host): bancarotta forzata di un giocatore. */
  forceBankruptcy?(
    state: GameState,
    targetPlayerId: PlayerId,
    creditorId: PlayerId | 'bank',
    theme: Theme,
  ): CommandResult;
  /** Ritiro definitivo di un giocatore, in qualsiasi fase: i beni tornano alla banca. */
  withdrawPlayer?(state: GameState, playerId: PlayerId, theme: Theme): CommandResult;
  /** Tempo scaduto: quello in corso diventa l'ultimo turno. */
  startFinalTurn?(state: GameState): CommandResult;
  /** Prossima mossa di un giocatore controllato dal computer. */
  chooseBotCommand?(
    state: GameState,
    playerId: PlayerId,
    theme: Theme,
    options?: { canPropose?: boolean },
  ): GameCommand | null;
  /** Strumento amministrativo opzionale (console/host): assegna un gruppo colore completo. */
  grantMonopoly?(
    state: GameState,
    targetPlayerId: PlayerId,
    group: ColorGroupId,
    theme: Theme,
  ): CommandResult;
  viewFor(state: GameState, viewerId: PlayerId | null): GameView;
  filterEventsForViewer(events: GameEvent[], viewerId: PlayerId | null): GameEvent[];
  netWorth(state: GameState, playerId: PlayerId, theme: Theme): number;
}

export const defaultEngine: GameEngineApi = {
  createGame,
  applyCommand,
  forceBankruptcy,
  grantMonopoly,
  withdrawPlayer,
  startFinalTurn,
  chooseBotCommand,
  viewFor,
  filterEventsForViewer,
  netWorth,
};

export type { CommandResult, CreateGameInput };
