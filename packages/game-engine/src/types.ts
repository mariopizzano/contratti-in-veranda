import type { GameEvent, GameState, PlayerId, RoomOptions, Theme, TokenId } from '@monopoly/protocol';

export interface NewGamePlayer {
  id: PlayerId;
  name: string;
  tokenId: TokenId;
  color: string;
}

export interface CreateGameInput {
  gameId: string;
  theme: Theme;
  options: RoomOptions;
  players: NewGamePlayer[];
  seed: string;
}

export interface CommandOk {
  ok: true;
  state: GameState;
  events: GameEvent[];
}

export interface CommandErr {
  ok: false;
  code: string;
  message: string;
}

export type CommandResult = CommandOk | CommandErr;
