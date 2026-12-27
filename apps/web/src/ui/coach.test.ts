import { describe, expect, it } from 'vitest';
import type { GameView } from '@monopoly/protocol';
import { tipFor } from './coach';
import { chosenName } from './theme';

function game(patch: Record<string, unknown> = {}): GameView {
  return {
    phase: 'awaiting_roll',
    activePlayerId: 'io',
    players: [
      { id: 'io', bankrupt: false, inJail: false },
      { id: 'altro', bankrupt: false, inJail: false },
    ],
    pendingPurchase: null,
    pendingCard: null,
    debt: null,
    auction: null,
    ...patch,
  } as unknown as GameView;
}
const tip = (g: GameView, readyModal: string | null = null, busy = false) => tipFor({ game: g, myId: 'io', busy, readyModal });

describe('suggerimenti della prima partita', () => {
  it('spiega il lancio, l’attesa e la fine del turno', () => {
    expect(tip(game())).toBe('roll');
    expect(tip(game({ activePlayerId: 'altro' }))).toBe('wait');
    expect(tip(game({ phase: 'awaiting_end_turn' }))).toBe('end');
    expect(tip(game({ players: [{ id: 'io', bankrupt: false, inJail: true }] }))).toBe('jail');
  });

  it('tace durante le animazioni, a partita finita e per chi è fallito', () => {
    expect(tip(game(), null, true)).toBeNull();
    expect(tip(game({ phase: 'game_over' }), 'gameover')).toBeNull();
    expect(tip(game({ players: [{ id: 'io', bankrupt: true, inJail: false }] }))).toBeNull();
  });

  it('spiega una decisione solo a chi deve prenderla', () => {
    expect(tip(game({ pendingPurchase: { playerId: 'io' } }), 'purchase')).toBe('purchase');
    expect(tip(game({ pendingPurchase: { playerId: 'altro' } }), 'purchase')).toBeNull();
    expect(tip(game({ debt: { debtorId: 'altro' } }), 'debt')).toBeNull();
    expect(tip(game({ auction: { activeBidders: ['altro', 'io'] } }), 'auction')).toBe('auction');
    expect(tip(game({ auction: { activeBidders: ['altro'] } }), 'auction')).toBeNull();
  });
});

describe('chosenName', () => {
  it('scarta solo i nomi assegnati in automatico', () => {
    expect(chosenName('Giocatore YCCA')).toBe('');
    expect(chosenName('Mario')).toBe('Mario');
    expect(chosenName(undefined)).toBe('');
  });
});
