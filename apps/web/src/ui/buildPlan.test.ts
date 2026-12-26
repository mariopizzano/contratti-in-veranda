import { describe, expect, it } from 'vitest';
import { DEFAULT_ROOM_OPTIONS, type GameView } from '@monopoly/protocol';
import { getTheme } from '@monopoly/themes';
import { addBuildRound, previewBuildPlan, removeBuildStep } from './buildPlan';

const theme = getTheme('classic');
// Azzurro: 6, 8, 9 — 50 a edificio.
const LIGHT_BLUE = [6, 8, 9];

function makeGame(over: { cash?: number; houses?: number[]; options?: object; buildings?: object; mortgaged?: number } = {}): GameView {
  const properties: Record<number, unknown> = {};
  LIGHT_BLUE.forEach((idx, i) => {
    properties[idx] = { owner: 'p1', houses: over.houses?.[i] ?? 0, mortgaged: over.mortgaged === idx };
  });
  return {
    phase: 'awaiting_roll',
    activePlayerId: 'p1',
    options: { ...DEFAULT_ROOM_OPTIONS, ...over.options },
    players: [
      { id: 'p1', cash: over.cash ?? 1500, bankrupt: false },
      { id: 'p2', cash: 1500, bankrupt: false },
    ],
    properties,
    buildings: { houses: 32, hotels: 12, ...over.buildings },
  } as unknown as GameView;
}

const levels = (game: GameView) => LIGHT_BLUE.map((i) => game.properties[i]!.houses);

describe('piano di costruzione', () => {
  it('applica i passi in ordine, scala cassa e banca e non tocca lo stato di partenza', () => {
    const game = makeGame();
    const result = previewBuildPlan(game, theme, 'p1', [6, 8, 9, 6]);
    expect(result.steps).toEqual([6, 8, 9, 6]);
    expect(result.cost).toBe(200);
    expect(levels(result.game)).toEqual([2, 1, 1]);
    expect(result.game.players[0]!.cash).toBe(1300);
    expect(result.game.players[1]!.cash).toBe(1500);
    expect(result.game.buildings.houses).toBe(28);
    expect(levels(game)).toEqual([0, 0, 0]);
    expect(game.players[0]!.cash).toBe(1500);
  });

  it('scarta i passi non uniformi', () => {
    expect(previewBuildPlan(makeGame(), theme, 'p1', [6, 6]).steps).toEqual([6]);
  });

  it('si ferma dove finiscono i soldi', () => {
    const result = previewBuildPlan(makeGame({ cash: 120 }), theme, 'p1', [6, 8, 9]);
    expect(result.steps).toEqual([6, 8]);
    expect(result.game.players[0]!.cash).toBe(20);
  });

  it('non costruisce fuori turno né con una strada ipotecata', () => {
    expect(previewBuildPlan({ ...makeGame(), activePlayerId: 'p2' }, theme, 'p1', [6]).steps).toEqual([]);
    expect(previewBuildPlan(makeGame({ mortgaged: 9 }), theme, 'p1', [6]).steps).toEqual([]);
  });

  it('l’albergo restituisce quattro case alla banca e quelle case servono al passo dopo', () => {
    const game = makeGame({
      houses: [4, 4, 3],
      options: { unlimitedBuildings: false },
      buildings: { houses: 0, hotels: 2 },
    });
    expect(previewBuildPlan(game, theme, 'p1', [9]).steps).toEqual([]);
    const full = makeGame({
      houses: [4, 4, 4],
      options: { unlimitedBuildings: false },
      buildings: { houses: 0, hotels: 2 },
    });
    const result = previewBuildPlan(full, theme, 'p1', [6, 8, 9]);
    expect(result.steps).toEqual([6, 8]);
    expect(result.game.buildings).toEqual({ houses: 8, hotels: 0 });
  });

  it('togliere un edificio fa cadere quelli che ne dipendevano', () => {
    const steps = removeBuildStep([6, 8, 9, 6], 8);
    expect(steps).toEqual([6, 9, 6]);
    expect(previewBuildPlan(makeGame(), theme, 'p1', steps).steps).toEqual([6, 9]);
    expect(removeBuildStep([6], 9)).toEqual([6]);
  });

  it('"uno su ogni strada" pareggia prima le strade più basse', () => {
    const game = makeGame({ houses: [1, 0, 0] });
    const first = addBuildRound(game, theme, 'p1', LIGHT_BLUE, []);
    expect(first).toEqual([8, 9]);
    expect(addBuildRound(game, theme, 'p1', LIGHT_BLUE, first)).toEqual([8, 9, 6, 8, 9]);
    expect(addBuildRound(makeGame({ houses: [5, 5, 5] }), theme, 'p1', LIGHT_BLUE, [])).toEqual([]);
  });
});
