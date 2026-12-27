import { useEffect, useRef, useState } from 'react';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router-dom';
import type { AnimationDirector, QualityLevel, TradeClickAction } from '@monopoly/protocol';
import { getTheme } from '@monopoly/themes';
import { Stage } from '../three';
import { createDirector } from '../director';
import { audio } from '../audio';
import {
  useGameStore,
  setGameUpdateHandler,
  currentThemeId,
  getRememberedRoom,
  tradeDraftToView,
} from '../store/gameStore';
import { haptic } from '../ui/mobile';
import { getStage } from '../stageBridge';
import { HomeScreen, LobbyScreen, GameHud, GlobalOverlays } from '../ui';
import { AccountPage } from '../features/account';
import './app.css';
import { useIsDark } from './theme-mode';

function resolveQuality(quality: 'auto' | QualityLevel): QualityLevel {
  if (quality !== 'auto') return quality;
  if (typeof window === 'undefined') return 'high';
  // Gli ambienti di test headless (Playwright) usano rendering software: quality bassa.
  if (navigator.webdriver) return 'low';
  const cores = navigator.hardwareConcurrency ?? 4;
  const width = window.innerWidth;
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
  if (saveData || cores <= 4 || width < 760) return 'low';
  if (cores <= 8 || width < 1400) return 'medium';
  return 'high';
}

/** Chi arriva dalla lobby del portale ha già il posto: entra senza passare dal modulo del nome. */
function hasSeat(code: string): boolean {
  return getRememberedRoom() === code || new URLSearchParams(window.location.search).has('portale');
}

function RoomRoute() {
  const { code = '' } = useParams();
  const room = useGameStore((s) => s.room);
  const game = useGameStore((s) => s.game);
  const leaveRoom = useGameStore((s) => s.leaveRoom);
  const joinRoom = useGameStore((s) => s.joinRoom);
  const clearError = useGameStore((s) => s.clearError);
  const upper = code.trim().toUpperCase();
  const [resuming, setResuming] = useState(
    () => !room && !!upper && hasSeat(upper),
  );
  const triedRef = useRef<string | null>(null);

  const mismatch = !!room && room.code !== upper;
  useEffect(() => {
    if (mismatch) leaveRoom();
  }, [mismatch, leaveRoom]);

  // Rientro automatico dopo un reload: se questo browser aveva già preso parte alla
  // stanza, rientra usando la sessione (cookie) senza richiedere di nuovo il nome.
  useEffect(() => {
    triedRef.current = null;
    setResuming(!useGameStore.getState().room && !!upper && hasSeat(upper));
  }, [upper]);

  useEffect(() => {
    if (!upper || room) return;
    if (!hasSeat(upper)) {
      setResuming(false);
      return;
    }
    if (triedRef.current === upper) return;
    triedRef.current = upper;
    void (async () => {
      await joinRoom(upper);
      const r = useGameStore.getState().room;
      if (!r || r.code !== upper) clearError();
      setResuming(false);
    })();
  }, [upper, room, joinRoom, clearError]);

  if (room && room.code === upper && room.status !== 'lobby' && game) {
    return <GameHud />;
  }
  if ((room && room.code === upper && room.status !== 'lobby' && !game) || (!room && resuming)) {
    return (
      <div className="route-loading" role="status" aria-live="polite">
        <div className="route-loading__card">
          <span className="spinner" aria-hidden="true" />
          <p>{!room ? 'Rientro nella stanza…' : 'Caricamento della partita…'}</p>
        </div>
      </div>
    );
  }
  return <LobbyScreen />;
}

function GameStage() {
  const themeId = useGameStore((s) => currentThemeId(s));
  const roomStatus = useGameStore((s) => s.room?.status ?? null);
  const game = useGameStore((s) => s.game);
  const myId = useGameStore((s) => s.myId);
  const quality = useGameStore((s) => s.quality);
  const cameraMode = useGameStore((s) => s.cameraMode);
  const animSpeed = useGameStore((s) => s.animSpeed);
  const reducedMotion = useGameStore((s) => s.reducedMotion);
  const tradeDraft = useGameStore((s) => s.tradeDraft);
  const selectedTradeId = useGameStore((s) => s.selectedTradeId);
  const selectedSpace = useGameStore((s) => s.selectedSpace);
  const selectSpace = useGameStore((s) => s.selectSpace);
  const dark = useIsDark(useGameStore((s) => s.themeMode));
  const gameId = game?.gameId ?? null;

  // La scena 3D si monta solo quando serve davvero (partita in corso/finita):
  // home e lobby sono schermate piene e non hanno bisogno del contesto WebGL.
  const mounted = roomStatus !== 'lobby' && roomStatus !== null && !!game;

  // Quando lo Stage monta a partita già iniziata, il reset del director può essere
  // arrivato prima della registrazione dello stage: allineiamo scena e modalità qui.
  useEffect(() => {
    if (!mounted || !gameId) return;
    const s = getStage();
    if (!s) return;
    const store = useGameStore.getState();
    const current = store.game;
    if (current && current.gameId === gameId) {
      s.sync(current);
      s.setSceneMode(current.phase === 'game_over' ? 'gameover' : 'playing');
      s.setCameraMode(store.cameraMode);
      s.setAnimationSpeed(store.animSpeed === 0 || store.reducedMotion ? 0 : store.animSpeed);
    }
  }, [mounted, gameId]);

  // I suoni dei dadi seguono l'animazione: tintinnio in mano, colpo quando toccano il tabellone.
  useEffect(() => {
    if (!mounted) return;
    const s = getStage();
    s?.setDiceSoundHandler((kind) => {
      audio.play(kind === 'shake' ? 'shake' : 'dice');
      if (!useGameStore.getState().muted) haptic(kind === 'shake' ? 12 : 28);
    });
    return () => s?.setDiceSoundHandler(null);
  }, [mounted]);

  // Scambio 3D: click sui contratti e sincronizzazione di bozza/offerta selezionata.
  useEffect(() => {
    if (!mounted || !gameId) return;
    const s = getStage();
    if (!s) return;
    s.setTradeClickHandler((action: TradeClickAction) => {
      useGameStore.getState().handleTradeAction(action);
    });
    const store = useGameStore.getState();
    s.setTradeDraft(tradeDraftToView(store.tradeDraft, store.myId));
    s.setSelectedTrade(store.selectedTradeId);
    return () => {
      s.setTradeClickHandler(null);
    };
  }, [mounted, gameId]);

  useEffect(() => {
    if (!mounted || !gameId) return;
    getStage()?.setTradeDraft(tradeDraftToView(tradeDraft, useGameStore.getState().myId));
  }, [tradeDraft, mounted, gameId, myId]);

  useEffect(() => {
    if (!mounted || !gameId) return;
    getStage()?.setSelectedTrade(selectedTradeId);
  }, [selectedTradeId, mounted, gameId]);

  if (!mounted || !game) return null;

  return (
    <Stage
      theme={getTheme(themeId)}
      game={game}
      myId={myId}
      quality={resolveQuality(quality)}
      cameraMode={cameraMode}
      animSpeed={animSpeed}
      reducedMotion={reducedMotion}
      selectedSpace={selectedSpace}
      dark={dark}
      onSpaceSelect={selectSpace}
      onUserCameraControl={(mode) => {
        if (useGameStore.getState().cameraMode !== mode) {
          useGameStore.getState().setCameraMode(mode);
        }
      }}
    />
  );
}

function Shell() {
  const connect = useGameStore((s) => s.connect);
  const roomCode = useGameStore((s) => s.room?.code ?? null);
  const roomStatus = useGameStore((s) => s.room?.status ?? null);
  const error = useGameStore((s) => s.error);
  const animSpeed = useGameStore((s) => s.animSpeed);
  const reducedMotion = useGameStore((s) => s.reducedMotion);
  const muted = useGameStore((s) => s.muted);
  const cameraMode = useGameStore((s) => s.cameraMode);
  const quality = useGameStore((s) => s.quality);
  const directorRef = useRef<AnimationDirector | null>(null);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const director = createDirector({
      speed: useGameStore.getState().animSpeed,
      reducedMotion: useGameStore.getState().reducedMotion,
      muted: useGameStore.getState().muted,
      cameraMode: useGameStore.getState().cameraMode,
      isViewer: (playerId) => playerId === useGameStore.getState().myId,
      callbacks: {
        onBusy: () => useGameStore.getState().presentationBusy(),
        onEventPresented: (event) => useGameStore.getState().presentationEvent(event),
        onRollSettled: (event) => useGameStore.getState().presentationRoll(event),
        onModalReady: (modal, seq) => useGameStore.getState().presentationModal(modal, seq),
        onIdle: (seq) => useGameStore.getState().presentationIdle(seq),
      },
    });
    directorRef.current = director;
    setGameUpdateHandler((payload) => director.handleUpdate(payload));
    connect();

    // Allinea la scena alle impostazioni correnti dello store.
    const stage = getStage();
    if (stage) {
      stage.setQuality(resolveQuality(useGameStore.getState().quality));
      stage.setCameraMode(useGameStore.getState().cameraMode);
      stage.setAnimationSpeed(useGameStore.getState().animSpeed);
    }

    const unlock = () => audio.unlock();
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      setGameUpdateHandler(null);
      director.dispose();
      directorRef.current = null;
    };
  }, [connect]);

  useEffect(() => {
    getStage()?.setQuality(resolveQuality(quality));
  }, [quality]);

  useEffect(() => {
    const d = directorRef.current;
    if (!d) return;
    d.setSpeed(animSpeed);
    d.setReducedMotion(reducedMotion);
    d.setMuted(muted);
    d.setCameraMode(cameraMode);
  }, [animSpeed, reducedMotion, muted, cameraMode]);

  useEffect(() => {
    if (!roomCode) {
      directorRef.current?.clear();
      getStage()?.setSceneMode('lobby');
      getStage()?.resetCamera();
    }
  }, [roomCode]);

  useEffect(() => {
    if (roomCode && roomStatus === 'lobby') {
      getStage()?.setSceneMode('lobby');
      getStage()?.resetCamera();
    }
  }, [roomCode, roomStatus]);

  // Se l'utente viene espulso o la stanza viene chiusa, torna alla home con il messaggio.
  useEffect(() => {
    if (roomCode || !error) return;
    if (error.code !== 'KICKED' && error.code !== 'ROOM_CLOSED') return;
    const basePath = APP_BASE_PATH;
    const path =
      basePath && (location.pathname === basePath || location.pathname.startsWith(`${basePath}/`))
        ? location.pathname.slice(basePath.length) || '/'
        : location.pathname;
    if (path.startsWith('/r/')) navigate('/', { replace: true });
  }, [roomCode, error, location.pathname, navigate]);

  return (
    <div className="app-shell">
      <div className="app-stage" aria-hidden="true">
        <GameStage />
      </div>
      <div className="app-ui">
        <Routes>
          <Route path="/" element={<HomeScreen />} />
          <Route path="/r/:code" element={<RoomRoute />} />
          <Route path="/account" element={<AccountPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <GlobalOverlays />
      </div>
    </div>
  );
}

/** Prefisso pubblico dell'app (es. `/monopoly`), vuoto quando è servita alla radice. */
const APP_BASE_PATH =
  import.meta.env.BASE_URL && import.meta.env.BASE_URL !== '/'
    ? import.meta.env.BASE_URL.replace(/\/+$/, '')
    : '';

export function App() {
  return (
    <BrowserRouter basename={APP_BASE_PATH || undefined}>
      <Shell />
    </BrowserRouter>
  );
}

export default App;
