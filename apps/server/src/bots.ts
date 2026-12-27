import type { GameEvent, PlayerId } from '@monopoly/protocol';
import type { RoomPlayerRecord, RoomRecord } from './rooms.js';

/** Nomi dei giocatori controllati dal computer. */
export const BOT_NAMES = ['Nonna Pina', 'Zio Gino', 'Rita', 'Tullio', 'Elsa', 'Nino', 'Bice'] as const;

/** Persone, esclusi i bot aggiunti in lobby. */
export function isHuman(player: RoomPlayerRecord): boolean {
  return !player.isBot;
}

export function anyHumanConnected(room: RoomRecord): boolean {
  return room.players.some((p) => isHuman(p) && p.connected);
}

/** Id dei giocatori per cui decide il computer: bot e assenti sostituiti. */
export function botControlled(room: RoomRecord): PlayerId[] {
  return room.players.filter((p) => p.isBot || p.autopilot).map((p) => p.id);
}

const BASE_MS = 1100;

/**
 * Attesa prima della prossima mossa di un bot: abbastanza perché chi guarda
 * veda finire le animazioni degli ultimi eventi alla velocità normale.
 */
export function botDelayFor(events: GameEvent[]): number {
  let ms = BASE_MS;
  for (const event of events) {
    switch (event.type) {
      case 'DiceRolled':
      case 'CardDiceRolled':
        ms += 3000;
        break;
      case 'TokenMoved':
        ms += 1800;
        break;
      case 'CardRevealed':
        ms += 4500;
        break;
      case 'PropertyOffered':
      case 'PropertyBought':
      case 'AuctionStarted':
      case 'Bankrupt':
        ms += 1500;
        break;
      case 'MoneyTransferred':
      case 'TurnStarted':
      case 'BuildingBuilt':
      case 'TradeAccepted':
        ms += 500;
        break;
      default:
    }
  }
  return Math.min(ms, 9000);
}
