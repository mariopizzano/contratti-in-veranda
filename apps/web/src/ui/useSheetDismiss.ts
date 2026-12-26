import { useRef, type PointerEvent } from 'react';

const CLOSE_AT = 64;

/** Trascinando in giù la testata di una scheda aperta dal basso la si chiude; sotto soglia torna su. */
export function useSheetDismiss(onClose: () => void) {
  const start = useRef<number | null>(null);
  const sheetOf = (e: PointerEvent<HTMLElement>): HTMLElement | null => e.currentTarget.closest<HTMLElement>('.space-card');
  const settle = (e: PointerEvent<HTMLElement>): void => {
    start.current = null;
    const sheet = sheetOf(e);
    if (sheet) sheet.style.transform = '';
  };
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType === 'mouse' || (e.target as HTMLElement).closest('button')) return;
      start.current = e.clientY;
      e.currentTarget.setPointerCapture?.(e.pointerId);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const sheet = sheetOf(e);
      if (start.current === null || !sheet) return;
      sheet.style.transform = `translateY(${Math.max(0, e.clientY - start.current)}px)`;
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      if (start.current === null) return;
      const moved = e.clientY - start.current;
      settle(e);
      if (moved > CLOSE_AT) onClose();
    },
    onPointerCancel: settle,
  };
}
