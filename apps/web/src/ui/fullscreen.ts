import { useEffect, useState } from 'react';

/**
 * Schermo intero della pagina. Safari su iPhone non lo offre alle pagine web: lì si ottiene aprendo
 * il gioco dall'icona nella schermata Home (`manifest.webmanifest`).
 */
type LegacyDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => void;
};
type LegacyElement = HTMLElement & { webkitRequestFullscreen?: () => void };

const STANDALONE_QUERY = '(display-mode: standalone), (display-mode: fullscreen)';

function isFullscreen(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as LegacyDocument;
  return Boolean(doc.fullscreenElement ?? doc.webkitFullscreenElement);
}

function canFullscreen(): boolean {
  if (typeof document === 'undefined') return false;
  const el = document.documentElement as LegacyElement | null;
  return Boolean(el && (el.requestFullscreen || el.webkitRequestFullscreen));
}

/** Aperto dall'icona: le barre del browser non ci sono già. */
function isInstalled(): boolean {
  if (typeof window === 'undefined' || isFullscreen()) return false;
  if ((navigator as Navigator & { standalone?: boolean }).standalone) return true;
  return typeof window.matchMedia === 'function' && window.matchMedia(STANDALONE_QUERY).matches;
}

/** Va chiamata dentro un tocco: i browser rifiutano le richieste non volute dall'utente. */
export async function toggleFullscreen(): Promise<void> {
  const doc = document as LegacyDocument;
  const el = document.documentElement as LegacyElement;
  try {
    if (isFullscreen()) {
      if (doc.exitFullscreen) await doc.exitFullscreen();
      else doc.webkitExitFullscreen?.();
    } else if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
    else el.webkitRequestFullscreen?.();
  } catch {
    /* rifiutato dal browser: si resta come prima */
  }
}

export interface FullscreenState {
  active: boolean;
  supported: boolean;
  installed: boolean;
}

export function useFullscreen(): FullscreenState {
  const [active, setActive] = useState(isFullscreen);
  useEffect(() => {
    // Si esce anche col gesto indietro o con Esc: conta lo stato vero, non l'ultimo tocco.
    const update = (): void => setActive(isFullscreen());
    update();
    document.addEventListener('fullscreenchange', update);
    document.addEventListener('webkitfullscreenchange', update);
    return () => {
      document.removeEventListener('fullscreenchange', update);
      document.removeEventListener('webkitfullscreenchange', update);
    };
  }, []);
  return { active, supported: canFullscreen(), installed: isInstalled() };
}
