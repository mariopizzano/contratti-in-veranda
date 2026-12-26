import { useEffect } from 'react';

/** Telefono in verticale o in orizzontale: stesse soglie dei layout in `hud-mobile.css`. */
export const PHONE_QUERY = '(max-width: 699px), (max-width: 1099px) and (max-height: 540px) and (min-aspect-ratio: 4/3)';

export function isPhone(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches;
}

/** Telefono o tablet: si gioca col dito. */
export function isTouch(): boolean {
  return isPhone() || (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);
}

/** Vibrazione breve dove esiste (Android); altrove non fa nulla. */
export function haptic(pattern: number | number[]): void {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* non disponibile */
  }
}

/** Tiene acceso lo schermo durante la partita: tra un turno e l'altro non si tocca nulla per minuti. */
export function useScreenAwake(active: boolean): void {
  useEffect(() => {
    if (!active || typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let done = false;
    const acquire = (): void => {
      if (done || document.visibilityState !== 'visible') return;
      navigator.wakeLock.request('screen').then(
        (l) => {
          if (done) void l.release();
          else lock = l;
        },
        () => {
          /* negato, ad esempio per batteria scarica */
        },
      );
    };
    acquire();
    // Il browser lo rilascia quando si cambia app: va richiesto al ritorno.
    document.addEventListener('visibilitychange', acquire);
    return () => {
      done = true;
      document.removeEventListener('visibilitychange', acquire);
      void lock?.release();
    };
  }, [active]);
}
