import { describe, expect, it } from 'vitest';
import type { GameView, PlayerState, Theme } from '@monopoly/protocol';
import { classicTheme } from '@monopoly/themes';
import {
  allPlayerWealth,
  currencyOf,
  describeTradeSummary,
  formatDeskMoney,
  isPropertyTradable,
  ownedPropertyIndexes,
  playerWealth,
  tradeBlockReason,
} from './wealth';

function player(id: string, name: string, cash: number, over: Partial<PlayerState> = {}): PlayerState {
  return {
    id,
    name,
    tokenId: 'tophat',
    color: '#e5484d',
    seat: 0,
    cash,
    position: 0,
    inJail: false,
    jailTurns: 0,
    jailCards: { chance: 0, community: 0 },
    bankrupt: false,
    ...over,
  };
}

function fakeGame(over: Partial<GameView> = {}): GameView {
  return {
    gameId: 'g1',
    themeId: 'classic',
    options: {
      themeId: 'classic',
      startingCash: 1500,
      auction: true,
      freeParkingJackpot: false,
      doubleGoSalary: false,
      unlimitedBuildings: false,
      buildWithoutMonopoly: false,
      turnTimerSeconds: 0,
      auctionStartBid: 10,
      auctionMinIncrement: 1,
    },
    players: [player('a', 'Mario', 1500, { seat: 0 }), player('b', 'Luca', 900, { seat: 1, color: '#3e8ef7' })],
    properties: {},
    phase: 'awaiting_roll',
    activePlayerId: 'a',
    turnNumber: 1,
    doublesCount: 0,
    lastRoll: null,
    rollAgain: false,
    pendingPurchase: null,
    auction: null,
    pendingCard: null,
    debt: null,
    trades: [],
    pot: 0,
    buildings: { houses: 32, hotels: 12 },
    winnerId: null,
    seq: 1,
    ...over,
  };
}

const theme: Theme = classicTheme;

describe('formatDeskMoney', () => {
  it('formatta con valuta del tema e separatore migliaia (€ 1.500)', () => {
    expect(formatDeskMoney(1500, '€')).toBe('€ 1.500');
    expect(formatDeskMoney(0, '€')).toBe('€ 0');
    expect(formatDeskMoney(500, '€')).toBe('€ 500');
    expect(formatDeskMoney(1234567, '€')).toBe('€ 1.234.567');
    expect(formatDeskMoney(999, '€')).toBe('€ 999');
  });

  it('arrotonda, gestisce negativi e valuta mancante', () => {
    expect(formatDeskMoney(1499.6, '€')).toBe('€ 1.500');
    expect(formatDeskMoney(-250, '€')).toBe('-€ 250');
    expect(formatDeskMoney(1200, '')).toBe('€ 1.200');
    expect(formatDeskMoney(Number.NaN, '€')).toBe('€ 0');
    expect(formatDeskMoney(2000, '$')).toBe('$ 2.000');
    expect(currencyOf(theme)).toBeTruthy();
    expect(currencyOf({ labels: { currency: '' } } as unknown as Theme)).toBe('€');
  });
});

describe('describeTradeSummary', () => {
  it('riassume il bundle con valuta del tema (€) e plurale corretto', () => {
    expect(describeTradeSummary({ cash: 150, propertyIds: [1, 3], jailCards: 0 }, '€')).toBe('€ 150 · 2 contratti');
    expect(describeTradeSummary({ cash: 0, propertyIds: [5], jailCards: 1 }, '€')).toBe('1 contratto · 1 carta');
    expect(describeTradeSummary({ cash: 0, propertyIds: [], jailCards: 2 }, '€')).toBe('2 carte');
    expect(describeTradeSummary({ cash: 0, propertyIds: [], jailCards: 0 }, '€')).toBe('—');
    expect(describeTradeSummary(null, '€')).toBe('—');
  });
});

describe('playerWealth', () => {
  it('somma cash + prezzi dei contratti + livello * houseCost (hotel = 5 livelli)', () => {
    const game = fakeGame({
      properties: {
        1: { owner: 'a', houses: 2, mortgaged: false }, // brown 60 + 2*50
        3: { owner: 'a', houses: 0, mortgaged: true }, // brown 60 (ipotecata: vale comunque il prezzo)
        5: { owner: 'a', houses: 0, mortgaged: false }, // stazione 200
        6: { owner: 'b', houses: 4, mortgaged: false }, // lightblue 100 + 4*50
        12: { owner: 'b', houses: 0, mortgaged: false }, // società 150
      },
    });
    const a = playerWealth(theme, game, 'a')!;
    expect(a.cash).toBe(1500);
    expect(a.propertyValue).toBe(60 + 60 + 200);
    expect(a.buildingValue).toBe(100);
    expect(a.immovableValue).toBe(420);
    expect(a.total).toBe(1920);
    expect(a.propertyCount).toBe(3);

    const b = playerWealth(theme, game, 'b')!;
    expect(b.cash).toBe(900);
    expect(b.propertyValue).toBe(100 + 150);
    expect(b.buildingValue).toBe(4 * 50);
    expect(b.immovableValue).toBe(450);
    expect(b.total).toBe(1350);
  });

  it('tratta hotel (5 livelli) come 5 * houseCost e ignora proprietà non possedute / senza deed', () => {
    const game = fakeGame({
      properties: {
        1: { owner: 'a', houses: 5, mortgaged: false }, // hotel: 60 + 5*50
        3: { owner: 'b', houses: 1, mortgaged: false },
        0: { owner: 'a', houses: 0, mortgaged: false }, // VIA: nessun deed → ignorata
      },
    });
    const a = playerWealth(theme, game, 'a')!;
    expect(a.propertyValue).toBe(60);
    expect(a.buildingValue).toBe(250);
    expect(a.total).toBe(1500 + 310);
    expect(a.propertyCount).toBe(1);
  });

  it('restituisce null per giocatore/partita assenti e mappa vuota senza partita', () => {
    expect(playerWealth(theme, null, 'a')).toBeNull();
    expect(playerWealth(theme, fakeGame(), 'zzz')).toBeNull();
    expect(allPlayerWealth(theme, null).size).toBe(0);
    const all = allPlayerWealth(theme, fakeGame());
    expect([...all.keys()]).toEqual(['a', 'b']);
    expect(all.get('a')!.total).toBe(1500);
  });
});

describe('ownedPropertyIndexes + isPropertyTradable', () => {
  const game = fakeGame({
    properties: {
      1: { owner: 'a', houses: 0, mortgaged: false },
      3: { owner: 'a', houses: 1, mortgaged: false }, // gruppo brown con edifici
      5: { owner: 'a', houses: 0, mortgaged: false },
      12: { owner: 'a', houses: 0, mortgaged: false },
      39: { owner: 'b', houses: 0, mortgaged: false },
    },
  });

  it('elenca i contratti posseduti in ordine di tabellone', () => {
    expect(ownedPropertyIndexes(theme, game, 'a')).toEqual([1, 3, 5, 12]);
    expect(ownedPropertyIndexes(theme, game, 'b')).toEqual([39]);
    expect(ownedPropertyIndexes(theme, null, 'a')).toEqual([]);
  });

  it('blocca tutte le strade del gruppo con edifici ma non stazioni/società', () => {
    expect(isPropertyTradable(theme, game, 1)).toBe(false);
    expect(isPropertyTradable(theme, game, 3)).toBe(false);
    expect(isPropertyTradable(theme, game, 5)).toBe(true);
    expect(isPropertyTradable(theme, game, 12)).toBe(true);
    expect(isPropertyTradable(theme, game, 39)).toBe(true);
    expect(isPropertyTradable(theme, game, 0)).toBe(false);
    expect(isPropertyTradable(theme, game, 2)).toBe(false); // Imprevisti: nessun deed
    expect(tradeBlockReason(theme, game, 1)).toBe('buildings');
    expect(tradeBlockReason(theme, game, 5)).toBeNull();
    expect(tradeBlockReason(theme, game, 3)).toBe('buildings');
  });

  it('senza edifici nel gruppo la strada torna scambiabile', () => {
    const clean = fakeGame({
      properties: { 1: { owner: 'a', houses: 0, mortgaged: false }, 3: { owner: 'a', houses: 0, mortgaged: false } },
    });
    expect(isPropertyTradable(theme, clean, 1)).toBe(true);
    expect(tradeBlockReason(theme, clean, 1)).toBeNull();
  });
});
