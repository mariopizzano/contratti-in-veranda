import { useSyncExternalStore } from 'react';

/** Preferenza dell'utente: 'auto' segue l'impostazione del dispositivo. */
export type ThemeMode = 'auto' | 'light' | 'dark';

const QUERY = '(prefers-color-scheme: dark)';

/** Applica la preferenza a <html>: i colori CSS seguono `color-scheme` (vedi styles/palette.css). */
export function applyThemeMode(mode: ThemeMode): void {
  if (typeof document === 'undefined') return;
  if (mode === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = mode;
}

function subscribe(onChange: () => void): () => void {
  const media = window.matchMedia?.(QUERY);
  media?.addEventListener?.('change', onChange);
  return () => media?.removeEventListener?.('change', onChange);
}

/** true se il tema effettivo è scuro (serve al canvas 3D, che non legge il CSS). */
export function useIsDark(mode: ThemeMode): boolean {
  const system = useSyncExternalStore(
    subscribe,
    () => window.matchMedia?.(QUERY)?.matches === true,
    () => false,
  );
  return mode === 'auto' ? system : mode === 'dark';
}
