import { useEffect } from 'react';
import { Crosshair, Maximize, Minus, Plus } from 'lucide-react';
import { getStage } from '../stageBridge';
import { useGameStore } from '../store/gameStore';

const STEP = 0.78;
const zoomIn = (): void => getStage()?.zoomCamera(STEP);
const zoomOut = (): void => getStage()?.zoomCamera(1 / STEP);

/**
 * Comandi della camera adatti al dispositivo: 'wide' (mouse) con zoom e scorciatoie da tastiera,
 * 'compact' (touch) solo con le due inquadrature, perché lì lo zoom si fa con le dita. La Dinamica
 * torna da sola al tabellone intero, quindi lì il tasto compare solo a camera libera.
 */
export function CameraControls({ layout }: { layout: 'wide' | 'compact' }) {
  const mode = useGameStore((s) => s.cameraMode);
  const applyCameraPreset = useGameStore((s) => s.applyCameraPreset);
  const wide = layout === 'wide';

  useEffect(() => {
    if (!wide) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (el?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (e.key === '+' || e.key === '=') zoomIn();
      else if (e.key === '-') zoomOut();
      else if (e.key === '0') applyCameraPreset('overview');
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [wide, applyCameraPreset]);

  return (
    <div className={`hud-camera hud-camera--${layout}`} role="group" aria-label="Inquadratura">
      {wide ? (
        <>
          <button type="button" className="hud-action" onClick={zoomIn} aria-label="Avvicina" title="Avvicina (+)">
            <Plus size={17} aria-hidden="true" />
          </button>
          <button type="button" className="hud-action" onClick={zoomOut} aria-label="Allontana" title="Allontana (−)">
            <Minus size={17} aria-hidden="true" />
          </button>
        </>
      ) : null}
      <button
        type="button"
        className="hud-action hud-camera__token"
        onClick={() => applyCameraPreset('myToken')}
        aria-label="Inquadra la mia pedina"
        title="Inquadra la mia pedina"
      >
        <Crosshair size={17} aria-hidden="true" />
      </button>
      {(wide ? mode !== 'overview' : mode === 'free') ? (
        <button
          type="button"
          className="hud-action"
          onClick={() => applyCameraPreset('overview')}
          aria-label="Mostra tutto il tabellone"
          title={wide ? 'Tutto il tabellone (0)' : 'Tutto il tabellone'}
        >
          <Maximize size={17} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
