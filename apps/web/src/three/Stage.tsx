import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CSSProperties, JSX } from 'react';
import { Canvas, type RootState } from '@react-three/fiber';
import { setStage } from '../stageBridge';
import { StageController } from './controller';
import { getArtForTheme } from './materials';
import { QUALITY_SETTINGS } from './quality';
import { Scene } from './Scene';
import type { StageProps } from './types';
import { sceneTones } from './tones';

const fallbackStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 24,
  textAlign: 'center',
  color: 'var(--c-ink)',
  background: 'var(--c-page)',
  fontFamily: 'Inter, system-ui, sans-serif',
  fontSize: 15,
  lineHeight: 1.5,
};

const overlayStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 24,
  pointerEvents: 'none',
  zIndex: 5,
};

const cardStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  maxWidth: 420,
  padding: '16px 20px',
  borderRadius: 14,
  color: 'var(--c-ink)',
  background: 'var(--c-surface)',
  border: '1px solid rgba(23, 32, 42, 0.12)',
  boxShadow: '0 12px 40px rgba(23, 32, 42, 0.18)',
  fontFamily: 'Inter, system-ui, sans-serif',
  textAlign: 'center',
};

/**
 * Full 3D stage. Mount it full-screen behind the HUD.
 * Registers the StageApi implementation through `setStage` while mounted.
 */
export function Stage({
  theme,
  game,
  myId,
  quality: qualityProp,
  cameraMode,
  animSpeed,
  reducedMotion,
  onUserCameraControl,
  onSpaceSelect,
  selectedSpace,
  dark = false,
}: StageProps): JSX.Element {
  const art = useMemo(() => getArtForTheme(theme), [theme]);
  const [controller] = useState(() => new StageController(theme, art));
  const [contextLost, setContextLost] = useState(false);
  const [glCanvas, setGlCanvas] = useState<HTMLCanvasElement | null>(null);
  const userCameraControlRef = useRef(onUserCameraControl);
  userCameraControlRef.current = onUserCameraControl;

  const quality = useSyncExternalStore(controller.subscribeQuality, controller.getQualitySnapshot, controller.getQualitySnapshot);
  const settings = QUALITY_SETTINGS[quality];

  /* --------------------------- data props → controller --------------------------- */
  useEffect(() => {
    controller.setTheme(theme, art);
  }, [controller, theme, art]);

  useEffect(() => {
    if (qualityProp !== undefined) controller.setQuality(qualityProp);
  }, [controller, qualityProp]);

  useEffect(() => {
    if (cameraMode !== undefined) controller.setCameraMode(cameraMode);
  }, [controller, cameraMode]);

  useEffect(() => {
    if (reducedMotion) controller.setAnimationSpeed(0);
    else if (animSpeed !== undefined) controller.setAnimationSpeed(animSpeed);
  }, [controller, animSpeed, reducedMotion]);

  useEffect(() => {
    controller.setMyId(myId);
  }, [controller, myId]);

  // First drag/pinch/wheel on the managed overview camera → notify the store (switches to 'free').
  useEffect(() => {
    controller.setUserCameraControlHandler((mode) => {
      userCameraControlRef.current?.(mode);
    });
    return () => controller.setUserCameraControlHandler(null);
  }, [controller]);

  // Passive prop: auto-sync only when entering a game or when the gameId changes.
  useEffect(() => {
    controller.onGameProp(game);
  }, [controller, game]);

  /* ----------------------- StageApi registration (bridge) ----------------------- */
  useEffect(() => {
    controller.setActive(true);
    setStage(controller);
    return () => {
      setStage(null);
      controller.setActive(false);
    };
  }, [controller]);

  /* ------------------------------ WebGL context loss ------------------------------ */
  useEffect(() => {
    if (!glCanvas) return;
    const onLost = (e: Event): void => {
      e.preventDefault();
      setContextLost(true);
    };
    const onRestored = (): void => setContextLost(false);
    glCanvas.addEventListener('webglcontextlost', onLost);
    glCanvas.addEventListener('webglcontextrestored', onRestored);
    return () => {
      glCanvas.removeEventListener('webglcontextlost', onLost);
      glCanvas.removeEventListener('webglcontextrestored', onRestored);
    };
  }, [glCanvas]);

  const handleCreated = useCallback((state: RootState) => {
    state.gl.toneMappingExposure = 1.0;
    setGlCanvas(state.gl.domElement);
  }, []);

  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', background: sceneTones(dark).background }}>
      <Canvas
        dpr={settings.dpr}
        shadows="soft"
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        camera={{ fov: 40, near: 0.1, far: 220, position: [8.1, 18.7, 11.8] }}
        onCreated={handleCreated}
        fallback={<div style={fallbackStyle}>WebGL non è disponibile su questo dispositivo: la scena 3D non può essere mostrata.</div>}
        style={{ position: 'absolute', inset: 0 }}
      >
        <Scene controller={controller} theme={theme} art={art} game={game} quality={quality} myId={myId} onSpaceSelect={onSpaceSelect} selectedSpace={selectedSpace} dark={dark} />
      </Canvas>

      {contextLost ? (
        <div role="alert" style={overlayStyle}>
          <div style={cardStyle}>
            <strong style={{ fontSize: 16 }}>Scena 3D temporaneamente non disponibile</strong>
            <span style={{ opacity: 0.86, fontSize: 13 }}>
              Il contesto grafico (WebGL) è andato perso. Attendi qualche secondo il ripristino automatico; se il problema
              persiste, ricarica la pagina.
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
