import { describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { DEFAULT_ROOM_OPTIONS, type GameView, type RoomState } from '@monopoly/protocol';
import { getTheme } from '@monopoly/themes';

/* Store finto pilotabile per test SSR delle barre. */
const harness = vi.hoisted(() => {
  const noop = () => undefined;
  const asyncOk = async () => ({ ok: true as const });
  const state: Record<string, unknown> = {
    presentedRoll: null as null | { dice: [number, number]; total: number; doubles: boolean },
    presentation: { busy: false, readyModal: null as string | null },
    sendCommand: asyncOk,
    clearError: noop,
    tradeDraft: null as unknown,
    selectedTradeId: null as string | null,
    startTradeDraft: noop,
    cancelTradeDraft: noop,
    toggleTradeProperty: noop,
    setTradeCash: noop,
    setTradeJailCards: noop,
    sendTradeDraft: asyncOk,
    selectTrade: noop,
    respondTrade: asyncOk,
    cancelTrade: asyncOk,
    setActiveView: noop,
    room: null as RoomState | null,
    game: null as GameView | null,
    myId: 'p1',
    session: null,
    paused: false,
    reducedMotion: false,
    cameraMode: 'overview' as 'overview' | 'dynamic' | 'free',
    setCameraMode: noop,
    activeView: 'game' as 'game' | 'properties' | 'menu' | 'trade',
    liveAnnouncement: '',
    leaveRoom: noop,
    returnToLobby: noop,
    setPaused: noop,
    error: null,
    connection: 'connected',
  };
  return { state };
});

vi.mock('../store/gameStore', () => {
  const useGameStore = (selector?: (s: Record<string, unknown>) => unknown): unknown =>
    selector ? selector(harness.state) : harness.state;
  const store = Object.assign(useGameStore, {
    getState: () => harness.state,
    setState: (patch: Record<string, unknown>) => {
      Object.assign(harness.state, patch);
    },
  });
  return {
    useGameStore: store,
    sortedTrades: (trades: unknown[]) => trades,
  };
});

vi.mock('./MenuScreen', () => ({
  MenuScreen: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="menu-screen">
      MENU_SCREEN
      <button type="button" onClick={onClose}>
        Torna al gioco
      </button>
    </div>
  ),
}));

vi.mock('./PropertyCardsGallery', () => ({
  PropertyCardsGallery: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="gallery-screen">
      GALLERY_SCREEN
      <button type="button" onClick={onClose}>
        Torna al gioco
      </button>
    </div>
  ),
}));

import { ActionDock } from './ActionDock';
import { TradeBar } from './TradeBar';
import { RollSummary } from './DiceFace';
import { GameHud } from './GameHud';

function renderClean(el: ReactElement): string {
  return renderToString(el).replace(/<!-- -->/g, '');
}

const theme = getTheme('classic');
const currency = '€';

function makeGame(patch: Partial<GameView> = {}): GameView {
  return {
    gameId: 'g1',
    themeId: 'classic',
    options: { ...DEFAULT_ROOM_OPTIONS, themeId: 'classic' },
    players: [
      {
        id: 'p1',
        name: 'Mario',
        tokenId: 'tophat',
        color: '#e5484d',
        seat: 0,
        cash: 1500,
        position: 0,
        inJail: false,
        jailTurns: 0,
        jailCards: { chance: 1, community: 0 },
        bankrupt: false,
      },
      {
        id: 'p2',
        name: 'Luca',
        tokenId: 'car',
        color: '#3e8ef7',
        seat: 1,
        cash: 1500,
        position: 0,
        inJail: false,
        jailTurns: 0,
        jailCards: { chance: 0, community: 0 },
        bankrupt: false,
      },
    ],
    properties: {},
    phase: 'awaiting_roll',
    activePlayerId: 'p1',
    turnNumber: 3,
    doublesCount: 0,
    lastRoll: { dice: [6, 6], total: 12, doubles: true },
    rollAgain: false,
    pendingPurchase: null,
    auction: null,
    pendingCard: null,
    debt: null,
    trades: [],
    pot: 0,
    buildings: { houses: 32, hotels: 12 },
    winnerId: null,
    seq: 10,
    ...patch,
  };
}

function renderDock(game: GameView, extra: Partial<Parameters<typeof ActionDock>[0]> = {}) {
  return renderClean(
    <ActionDock
      game={game}
      theme={theme}
      myId="p1"
      currency={currency}
      isPaused={false}
      isHost
      connectedMap={new Map([['p1', true], ['p2', true]])}
      onOpenProperties={() => undefined}
      onOpenTrade={() => undefined}
      onResume={() => undefined}
      onReturnToLobby={() => undefined}
      onExit={() => undefined}
      {...extra}
    />,
  );
}

describe('HUD smoke (SSR, store finto)', () => {
  it('RollSummary legge solo presentedRoll e non mostra nulla durante busy', () => {
    harness.state.presentation = { busy: false, readyModal: null };
    harness.state.presentedRoll = null;
    expect(renderClean(<RollSummary />)).toBe('');

    harness.state.presentedRoll = { dice: [4, 3], total: 7, doubles: false };
    const html = renderClean(<RollSummary />);
    expect(html).toContain('4');
    expect(html).toContain('3');
    expect(html).toContain('7');
    expect(html).not.toContain('Doppio');

    harness.state.presentedRoll = { dice: [4, 4], total: 8, doubles: true };
    expect(renderClean(<RollSummary />)).toContain('Doppio');

    harness.state.presentation = { busy: true, readyModal: null };
    expect(renderClean(<RollSummary />)).toBe('');
    harness.state.presentation = { busy: false, readyModal: null };
    harness.state.presentedRoll = null;
  });

  it('busy mostra solo Azione in corso…', () => {
    harness.state.presentation = { busy: true, readyModal: null };
    harness.state.presentedRoll = { dice: [4, 3], total: 7, doubles: false };
    const html = renderDock(makeGame());
    expect(html).toContain('Azione in corso…');
    expect(html).not.toContain('Lancia i dadi');
    expect(html).not.toContain('roll-summary');
    harness.state.presentation = { busy: false, readyModal: null };
    harness.state.presentedRoll = null;
  });

  it('turno: Lancia i dadi + riepilogo dadi; fine turno con Le mie proprietà', () => {
    const html = renderDock(makeGame());
    expect(html).toContain('Lancia i dadi');
    harness.state.presentedRoll = { dice: [4, 3], total: 7, doubles: false };
    const html2 = renderDock(makeGame());
    expect(html2).toContain('roll-summary');
    harness.state.presentedRoll = null;
    const end = renderDock(makeGame({ phase: 'awaiting_end_turn' }));
    expect(end).toContain('Fine turno');
    expect(end).toContain('Gestisci proprietà');
  });

  it('prigione: Paga, Usa carta, Tira per il doppio', () => {
    const game = makeGame({
      players: makeGame().players.map((p) => (p.id === 'p1' ? { ...p, inJail: true, jailTurns: 1 } : p)),
    });
    const html = renderDock(game);
    expect(html).toContain('Paga € 50');
    expect(html).toContain('Usa carta');
    expect(html).toContain('Tira per il doppio');
  });

  it('acquisto: comandi per chi decide, attesa per gli altri', () => {
    harness.state.presentation = { busy: false, readyModal: 'purchase' };
    const game = makeGame({
      phase: 'pending_purchase',
      pendingPurchase: { spaceIndex: 1, playerId: 'p1', price: 60 },
    });
    const html = renderDock(game);
    expect(html).toContain('Compra € 60');
    expect(html).toContain('Rifiuta e metti all');
    const other = renderClean(
      <ActionDock
        game={game}
        theme={theme}
        myId="p2"
        currency={currency}
        isPaused={false}
        isHost={false}
        connectedMap={new Map([['p1', true], ['p2', true]])}
        onOpenProperties={() => undefined}
        onOpenTrade={() => undefined}
        onResume={() => undefined}
        onReturnToLobby={() => undefined}
        onExit={() => undefined}
      />,
    );
    expect(other).toContain('sta decidendo su');
    expect(other).not.toContain('Compra €');
    harness.state.presentation = { busy: false, readyModal: null };
  });

  it('asta: offerente, miglior offerente, passato', () => {
    harness.state.presentation = { busy: false, readyModal: 'auction' };
    const base = makeGame({ phase: 'auction' });
    const auction = {
      spaceIndex: 1,
      highestBid: 0,
      highestBidder: null as string | null,
      activeBidders: ['p1', 'p2'],
      passed: [] as string[],
      minBid: 10,
    };
    let html = renderDock({ ...base, auction });
    expect(html).toContain('Offri € 10');
    expect(html).toContain('Passa');
    expect(html).toContain('+1');
    expect(html).toContain('+50');
    expect(html).toContain('+100');

    html = renderDock({ ...base, auction: { ...auction, highestBid: 10, highestBidder: 'p1', minBid: 11 } });
    expect(html).toContain('Sei il miglior offerente');
    expect(html).not.toContain('>Passa<');

    html = renderDock({ ...base, auction: { ...auction, passed: ['p1'], highestBid: 10, highestBidder: 'p2', minBid: 11 } });
    expect(html).toContain('Hai passato');
    expect(html).not.toContain('>Passa<');
    harness.state.presentation = { busy: false, readyModal: null };
  });

  it('carta: solo pulsante per chi pesca, attesa per gli altri', () => {
    harness.state.presentation = { busy: false, readyModal: 'card' };
    const game = makeGame({
      phase: 'pending_card',
      pendingCard: { playerId: 'p1', deck: 'chance', cardId: 'c1', text: 'SEGRETO_CARTA', effect: null },
    });
    const html = renderDock(game);
    expect(html).toContain('Ho letto, continua');
    expect(html).not.toContain('SEGRETO_CARTA');
    const other = renderClean(
      <ActionDock
        game={game}
        theme={theme}
        myId="p2"
        currency={currency}
        isPaused={false}
        isHost={false}
        connectedMap={new Map([['p1', true], ['p2', true]])}
        onOpenProperties={() => undefined}
        onOpenTrade={() => undefined}
        onResume={() => undefined}
        onReturnToLobby={() => undefined}
        onExit={() => undefined}
      />,
    );
    expect(other).toContain('Mario');
    expect(other).toContain('sta leggendo…');
    expect(other).not.toContain('SEGRETO_CARTA');
    expect(other).not.toContain('Ho letto');
    harness.state.presentation = { busy: false, readyModal: null };
  });

  it('debito: debitore e attesa; game over host', () => {
    harness.state.presentation = { busy: false, readyModal: 'debt' };
    const game = makeGame({
      phase: 'pending_debt',
      debt: { debtorId: 'p1', creditorId: 'p2', amount: 120, reason: 'rent' },
    });
    const html = renderDock(game);
    expect(html).toContain('Paga € 120');
    expect(html).toContain('Dichiara bancarotta');
    expect(html).toContain('Le mie proprietà');
    const other = renderClean(
      <ActionDock
        game={game}
        theme={theme}
        myId="p2"
        currency={currency}
        isPaused={false}
        isHost={false}
        connectedMap={new Map([['p1', true], ['p2', true]])}
        onOpenProperties={() => undefined}
        onOpenTrade={() => undefined}
        onResume={() => undefined}
        onReturnToLobby={() => undefined}
        onExit={() => undefined}
      />,
    );
    expect(other).toContain('deve pagare');
    harness.state.presentation = { busy: false, readyModal: 'gameover' };
    const over = renderDock(makeGame({ phase: 'game_over', winnerId: 'p2' }));
    expect(over).toContain('Vincitore: Luca');
    expect(over).toContain('Nuova partita');
    expect(over).toContain('Esci');
    harness.state.presentation = { busy: false, readyModal: null };
  });

  it('pausa e attesa offline', () => {
    harness.state.presentation = { busy: false, readyModal: null };
    const paused = renderDock(makeGame(), { isPaused: true, isHost: true });
    expect(paused).toContain('Partita in pausa');
    expect(paused).toContain('Riprendi');
    const pausedGuest = renderDock(makeGame(), { isPaused: true, isHost: false });
    expect(pausedGuest).not.toContain('Riprendi');
    const game = makeGame({ activePlayerId: 'p2' });
    const offline = renderDock(game, { connectedMap: new Map([['p1', true], ['p2', false]]) });
    expect(offline).toContain('In attesa di Luca…');
    expect(offline).not.toContain('Lancia i dadi');
  });

  it('scambio: offerte, bozza e controlli', () => {
    const game = makeGame({
      properties: { 1: { owner: 'p1', houses: 0, mortgaged: false }, 3: { owner: 'p2', houses: 0, mortgaged: false } },
      trades: [
        { id: 't1', fromPlayerId: 'p2', toPlayerId: 'p1', give: { cash: 50, propertyIds: [], jailCards: 0 }, receive: { cash: 0, propertyIds: [], jailCards: 0 } },
        { id: 't2', fromPlayerId: 'p1', toPlayerId: 'p2', give: { cash: 0, propertyIds: [], jailCards: 0 }, receive: { cash: 0, propertyIds: [], jailCards: 0 } },
      ],
    });
    harness.state.tradeDraft = null;
    harness.state.selectedTradeId = null;
    let html = renderClean(<TradeBar game={game} theme={theme} myId="p1" currency={currency} />);
    expect(html).toContain('Proponi uno scambio a Luca');
    expect(html).toContain('Ti offre');
    expect(html).toContain('Ti chiede');
    expect(html).toContain('Accetta');
    expect(html).toContain('Rifiuta');
    expect(html).toContain('Annulla');
    expect(html).toContain('Chiudi');

    harness.state.tradeDraft = {
      targetId: 'p2',
      give: { cash: 10, propertyIds: [1], jailCards: 0 },
      receive: { cash: 0, propertyIds: [], jailCards: 0 },
    };
    html = renderClean(<TradeBar game={game} theme={theme} myId="p1" currency={currency} />);
    expect(html).toContain('Proposta a Luca');
    expect(html).toContain('Invia proposta');
    expect(html).toContain('Offri a Luca');
    expect(html).toContain('Chiedi a Luca');
    expect(html).not.toMatch(/>(Dai|Ricevi)</);
    expect(html).toContain('-50');
    expect(html).toContain('+50');
    expect(html).toContain('Carte esci di prigione');
    expect(html).toContain('Vicolo Corto');
    harness.state.tradeDraft = null;
  });

  it('GameHud: barra superiore, gate busy, carta sr-only, viste piene', () => {
    const game = makeGame();
    const room: RoomState = {
      code: 'ABC123',
      status: 'playing',
      hostId: 'p1',
      settings: { ...DEFAULT_ROOM_OPTIONS, themeId: 'classic', maxPlayers: 6 },
      players: [
        { id: 'p1', name: 'Mario', tokenId: 'tophat', color: '#e5484d', isHost: true, ready: true, connected: true, isGuest: false },
        { id: 'p2', name: 'Luca', tokenId: 'car', color: '#3e8ef7', isHost: false, ready: true, connected: false, isGuest: false },
      ],
      game,
      paused: false,
      createdAt: 1,
      updatedAt: 1,
    };
    Object.assign(harness.state, {
      room,
      game,
      myId: 'p1',
      activeView: 'game',
      presentation: { busy: false, readyModal: null },
      presentedRoll: null,
      liveAnnouncement: 'Turno di Mario.',
      cameraMode: 'overview',
    });

    const renderHud = () =>
      renderClean(
        <MemoryRouter>
          <GameHud />
        </MemoryRouter>,
      );

    // Barra superiore: stanza, giocatori, offline, azioni, camera, menu.
    let html = renderHud();
    expect(html).toContain('ABC123');
    expect(html).toContain('Mario');
    expect(html).toContain('€ 1.500');
    expect(html).toContain('Offline');
    expect(html).toContain('Le mie proprietà');
    expect(html).toContain('Scambia');
    expect(html).toContain('Camera: Panoramica');
    expect(html).toContain('Menu');
    expect(html).toContain('Lancia i dadi');
    expect(html).toContain('Turno di Mario.');
    // Niente overlay informativi residui.
    expect(html).not.toContain('ui-overlay');
    expect(html).not.toContain('ui-drawer');

    // Gate presentazione: durante busy solo "Azione in corso…" e nessun totale dadi.
    harness.state.presentation = { busy: true, readyModal: null };
    harness.state.presentedRoll = { dice: [4, 3], total: 7, doubles: false };
    html = renderHud();
    expect(html).toContain('Azione in corso…');
    expect(html).not.toContain('Lancia i dadi');
    expect(html).not.toContain('roll-summary');

    // Carta: per chi pesca solo pulsante; testo solo dentro sr-only.
    harness.state.presentation = { busy: false, readyModal: 'card' };
    harness.state.presentedRoll = null;
    harness.state.game = {
      ...game,
      phase: 'pending_card',
      pendingCard: { playerId: 'p1', deck: 'chance', cardId: 'c1', text: 'TESTO_CARTA_SEGRETO', effect: null },
    };
    html = renderHud();
    expect(html).toContain('Ho letto, continua');
    const srOnlyBlocks = html.match(/<div class="sr-only"[^>]*>.*?<\/div>/g) ?? [];
    expect(srOnlyBlocks.join(' ')).toContain('TESTO_CARTA_SEGRETO');
    const withoutSrOnly = html.replace(/<div class="sr-only"[^>]*>.*?<\/div>/g, '');
    expect(withoutSrOnly).not.toContain('TESTO_CARTA_SEGRETO');

    // Viste piene locali.
    harness.state.game = game;
    harness.state.presentation = { busy: false, readyModal: null };
    harness.state.activeView = 'properties';
    html = renderHud();
    expect(html).toContain('GALLERY_SCREEN');
    expect(html).not.toContain('hud-top');
    harness.state.activeView = 'menu';
    html = renderHud();
    expect(html).toContain('MENU_SCREEN');

    // Modalità scambio: barra scambio al posto della barra comandi.
    harness.state.activeView = 'trade';
    harness.state.tradeDraft = null;
    html = renderHud();
    expect(html).toContain('trade-bar');
    expect(html).not.toContain('Lancia i dadi');
    expect(html).toContain('Chiudi');

    harness.state.activeView = 'game';
  });
});
