import { beforeEach, describe, expect, it } from 'vitest';
import type { GameView } from '@monopoly/protocol';
import { useGameStore } from './gameStore';

const view = (phase: GameView['phase']) =>
  ({ phase, players: [], trades: [], pendingCard: null, activePlayerId: 'p2' }) as unknown as GameView;

describe('presentazione: prompt annunciati in ritardo', () => {
  beforeEach(() => {
    useGameStore.setState({ game: null, presentation: { busy: false, readyModal: null } });
  });

  it('un prompt già superato non resta aperto quando la coda finisce', () => {
    // Chi guarda è indietro: l'offerta d'acquisto viene animata quando il turno è già passato.
    useGameStore.setState({ game: view('awaiting_roll') });
    const store = useGameStore.getState();
    store.presentationBusy();
    store.presentationModal('purchase', 5);
    expect(useGameStore.getState().presentation).toEqual({ busy: true, readyModal: null });
    store.presentationIdle(6);
    expect(useGameStore.getState().presentation).toEqual({ busy: false, readyModal: null });
  });

  it('il prompt della fase corrente si apre subito e resta dopo la fine della coda', () => {
    useGameStore.setState({ game: view('pending_purchase') });
    const store = useGameStore.getState();
    store.presentationBusy();
    store.presentationModal('purchase', 5);
    expect(useGameStore.getState().presentation).toEqual({ busy: false, readyModal: 'purchase' });
    store.presentationIdle(5);
    expect(useGameStore.getState().presentation).toEqual({ busy: false, readyModal: 'purchase' });
  });
});
