import type { StageApi } from '@monopoly/protocol';

/**
 * Ponte tra la scena 3D (A7, che chiama setStage) e la regia (A8, che chiama getStage).
 * Proprietà del lead: non modificare senza accordo.
 */
let currentStage: StageApi | null = null;

export function setStage(api: StageApi | null): void {
  currentStage = api;
}

export function getStage(): StageApi | null {
  return currentStage;
}
