import type { GameView, Theme } from '@monopoly/protocol';
import { propertyActionPlan } from './theme';

/**
 * Pianificazione degli edifici di un gruppo: una lista ordinata di caselle, una per edificio.
 * Le regole restano quelle di `propertyActionPlan` (le stesse del motore), applicate passo passo
 * a una copia dello stato: qui non si decide nulla di nuovo.
 */
export interface BuildPreview {
  /** Stato della partita come sarebbe dopo il piano. */
  game: GameView;
  /** Passi validi, nell'ordine in cui vanno inviati. */
  steps: number[];
  /** Costo totale dei passi validi. */
  cost: number;
}

export function previewBuildPlan(
  game: GameView,
  theme: Theme,
  playerId: string,
  steps: readonly number[],
): BuildPreview {
  let current = game;
  const applied: number[] = [];
  let cost = 0;
  for (const spaceIndex of steps) {
    const { build } = propertyActionPlan(current, theme, spaceIndex, playerId);
    const prop = current.properties?.[spaceIndex];
    if (!build.enabled || !prop) continue;
    const hotel = prop.houses === 4;
    current = {
      ...current,
      properties: { ...current.properties, [spaceIndex]: { ...prop, houses: prop.houses + 1 } },
      players: current.players.map((p) => (p.id === playerId ? { ...p, cash: p.cash - build.amount } : p)),
      // L'albergo restituisce alla banca le quattro case che sostituisce.
      buildings: {
        houses: current.buildings.houses + (hotel ? 4 : -1),
        hotels: current.buildings.hotels - (hotel ? 1 : 0),
      },
    };
    applied.push(spaceIndex);
    cost += build.amount;
  }
  return { game: current, steps: applied, cost };
}

/** Toglie l'ultimo edificio previsto su una casella; i passi non più validi cadono nell'anteprima. */
export function removeBuildStep(steps: readonly number[], spaceIndex: number): number[] {
  const at = steps.lastIndexOf(spaceIndex);
  return at < 0 ? [...steps] : [...steps.slice(0, at), ...steps.slice(at + 1)];
}

/** Aggiunge un edificio a ciascuna delle strade meno edificate, finché regole e cassa lo permettono. */
export function addBuildRound(
  game: GameView,
  theme: Theme,
  playerId: string,
  streets: readonly number[],
  steps: readonly number[],
): number[] {
  const before = previewBuildPlan(game, theme, playerId, steps);
  const levelOf = (index: number) => before.game.properties?.[index]?.houses ?? 0;
  const lowest = Math.min(...streets.map(levelOf));
  const round = streets.filter((index) => levelOf(index) === lowest);
  return previewBuildPlan(game, theme, playerId, [...before.steps, ...round]).steps;
}
