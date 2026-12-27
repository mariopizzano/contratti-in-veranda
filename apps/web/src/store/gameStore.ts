import { applyThemeMode, type ThemeMode } from '../app/theme-mode';
import { create } from 'zustand';
import type {
  Ack,
  AnimationSpeed,
  CameraMode,
  CameraPreset,
  CardDiceRolledEvent,
  DiceRolledEvent,
  DiceRoll,
  GameCommand,
  GameEvent,
  GameUpdatePayload,
  GameView,
  PresentationModal,
  QualityLevel,
  RoomCreateInput,
  RoomReactInput,
  RoomReaction,
  RoomSettings,
  RoomState,
  SessionInfo,
  ThemeId,
  TokenId,
  TradeBundle,
  TradeClickAction,
  TradeDraftView,
  TradeOffer,
} from '@monopoly/protocol';
import { getTheme } from '@monopoly/themes';
import { humanizeEvent } from '../director';
import { isPhone } from '../ui/mobile';
import { getStage } from '../stageBridge';
import { connectSocket, getSocket } from '../socket/socket';

const REMEMBERED_ROOM_KEY = 'mono_room';
const SETTINGS_KEY = 'mono_settings_v2';

/** Ricorda nel browser l'ultima stanza a cui si è preso parte (per il rientro dopo un reload). */
function rememberRoom(code: string | null): void {
  try {
    if (typeof window === 'undefined') return;
    if (code) window.localStorage.setItem(REMEMBERED_ROOM_KEY, code);
    else window.localStorage.removeItem(REMEMBERED_ROOM_KEY);
  } catch {
    // localStorage può essere disabilitato: il rientro automatico semplicemente non avverrà.
  }
}

export function getRememberedRoom(): string | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage.getItem(REMEMBERED_ROOM_KEY);
  } catch {
    return null;
  }
}

interface PersistedSettings {
  cameraMode?: CameraMode;
  animSpeed?: AnimationSpeed;
  quality?: 'auto' | QualityLevel;
  muted?: boolean;
  reducedMotion?: boolean;
  themeMode?: ThemeMode;
  reactionsOn?: boolean;
}

function readPersistedSettings(): PersistedSettings {
  try {
    if (typeof window === 'undefined') return {};
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as PersistedSettings;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function persistSettings(patch: PersistedSettings): void {
  try {
    if (typeof window === 'undefined') return;
    const current = readPersistedSettings();
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...current, ...patch }));
  } catch {
    // ignora
  }
}

const EVENT_LABELS: Partial<Record<GameEvent['type'], string>> = {
  GameStarted: 'Partita avviata',
  TurnStarted: 'Inizio turno',
  DiceRolled: 'Lancio dei dadi',
  TokenMoved: 'Movimento segnalino',
  RentCharged: 'Affitto',
  MoneyTransferred: 'Pagamento',
  PropertyOffered: 'Proprietà disponibile',
  PropertyBought: 'Proprietà acquistata',
  PropertiesGranted: 'Monopolio assegnato',
  AuctionStarted: 'Asta avviata',
  BidPlaced: 'Offerta',
  BidPassed: 'Passo',
  AuctionEnded: 'Asta conclusa',
  CardDrawn: 'Carta pescata',
  CardResolved: 'Carta risolta',
  CardDiceRolled: 'Dadi carta',
  JailRelease: 'Uscita di prigione',
  Jailed: 'In prigione',
  BuildingBuilt: 'Edificio costruito',
  BuildingSold: 'Edificio venduto',
  PropertyMortgaged: 'Proprietà ipotecata',
  PropertyUnmortgaged: 'Ipoteca estinta',
  RepairsAssessed: 'Riparazioni',
  TradeProposed: 'Proposta di scambio',
  TradeAccepted: 'Scambio accettato',
  TradeDeclined: 'Scambio rifiutato',
  TradeCancelled: 'Scambio annullato',
  DebtStarted: 'Debito',
  DebtPaid: 'Debito saldato',
  Bankrupt: 'Bancarotta',
  TurnEnded: 'Fine turno',
  GameEnded: 'Fine partita',
};

function fallbackHumanize(event: GameEvent): string {
  return EVENT_LABELS[event.type] ?? event.type;
}

function describeEvent(event: GameEvent, game: GameView | null): string {
  try {
    const theme = getTheme(game?.themeId ?? 'classic');
    const text = humanizeEvent(event, theme, game);
    if (text) return text;
  } catch {
    // ignora e usa il fallback
  }
  return fallbackHumanize(event);
}

export interface LogEntry {
  id: string;
  seq: number;
  text: string;
  ts: number;
  kind: string;
}

export interface PresentationState {
  /** true mentre la regia sta animando: l'HUD blocca i comandi e nasconde i contenuti di fase. */
  busy: boolean;
  /** Prompt/modale di fase pronto (solo dopo la fine delle animazioni che lo precedono). */
  readyModal: PresentationModal | null;
}

export interface TradeDraftState {
  targetId: string;
  give: TradeBundle;
  receive: TradeBundle;
}

export type ActiveView = 'game' | 'properties' | 'menu' | 'trade';

export interface GameStoreState {
  connection: 'connecting' | 'connected' | 'reconnecting' | 'offline';
  session: SessionInfo | null;
  room: RoomState | null;
  game: GameView | null;
  myId: string;
  error: { code: string; message: string } | null;
  log: LogEntry[];
  liveAnnouncement: string;

  /** Stato di presentazione sincronizzato con la regia 3D. */
  presentation: PresentationState;
  /** Ultimo tiro mostrato: aggiornato solo quando i dadi 3D si sono fermati. */
  presentedRoll: DiceRoll | null;

  animSpeed: AnimationSpeed;
  quality: 'auto' | QualityLevel;
  cameraMode: CameraMode;
  muted: boolean;
  reducedMotion: boolean;
  themeMode: ThemeMode;
  paused: boolean;
  /** Reazioni e dispetti degli altri: se spente non si vedono e non si inviano. */
  reactionsOn: boolean;
  /** Reazioni visibili in questo momento. */
  reactions: Array<RoomReaction & { id: number }>;

  /** Vista locale piena (nessun overlay sul tavolo): gioco, galleria carte, menu, scambio. */
  activeView: ActiveView;
  tradeDraft: TradeDraftState | null;
  selectedTradeId: string | null;
  /** Casella di cui è aperta la scheda rapida (clic sul tabellone). */
  selectedSpace: number | null;

  connect(): void;
  refreshSession(): Promise<void>;
  createRoom(name: string, tokenId?: TokenId, settings?: Partial<RoomSettings>): Promise<void>;
  joinRoom(code: string, name?: string, tokenId?: TokenId): Promise<void>;
  leaveRoom(): void;
  /** Esce e torna dove si è formato il gruppo: lobby del portale, oppure home del gioco. */
  exitRoom(goHome: () => void): void;
  updateSettings(patch: Partial<RoomSettings>): void;
  chooseToken(tokenId: TokenId): void;
  setReady(ready: boolean): void;
  kickPlayer(playerId: string): void;
  startGame(): void;
  addBot(): void;
  /** Host: un bot gioca al posto di chi è offline, finché non rientra. */
  setAutopilot(playerId: string): Promise<Ack>;
  react(input: RoomReactInput): void;
  setReactionsOn(on: boolean): void;
  returnToLobby(): void;
  setPaused(paused: boolean): void;
  /** Ritiro proprio, oppure (host) espulsione di un altro giocatore. */
  withdraw(playerId: string): Promise<Ack>;
  sendCommand(command: GameCommand): Promise<Ack>;
  setAnimSpeed(speed: AnimationSpeed): void;
  setQuality(quality: 'auto' | QualityLevel): void;
  setCameraMode(mode: CameraMode): void;
  setThemeMode(mode: ThemeMode): void;
  applyCameraPreset(preset: CameraPreset): void;
  selectSpace(space: number | null): void;
  setMuted(muted: boolean): void;
  setReducedMotion(reduced: boolean): void;
  clearError(): void;
  clearLog(): void;
  setActiveView(view: ActiveView): void;

  /* Callback della regia (usate da App). */
  presentationBusy(): void;
  presentationEvent(event: GameEvent): void;
  presentationRoll(event: DiceRolledEvent | CardDiceRolledEvent): void;
  presentationModal(modal: PresentationModal, seq: number): void;
  presentationIdle(seq: number): void;

  /* Scambio 3D. */
  startTradeDraft(targetId: string): void;
  cancelTradeDraft(): void;
  toggleTradeProperty(side: 'give' | 'receive', spaceIndex: number): void;
  setTradeCash(side: 'give' | 'receive', amount: number): void;
  setTradeJailCards(side: 'give' | 'receive', value: number): void;
  handleTradeAction(action: TradeClickAction): void;
  sendTradeDraft(): Promise<Ack>;
  selectTrade(tradeId: string | null): void;
  respondTrade(tradeId: string, accept: boolean): Promise<Ack>;
  cancelTrade(tradeId: string): Promise<Ack>;
}

const REACTION_VISIBLE_MS = 2600;
let reactionSeq = 0;
let handlersInstalled = false;
let connectPromise: Promise<void> | null = null;
let sessionPromise: Promise<void> | null = null;
let gameUpdateHandler: ((payload: GameUpdatePayload) => void) | null = null;

/** Il lead registra qui il director (A8) per ricevere i game:update. */
export function setGameUpdateHandler(fn: ((payload: GameUpdatePayload) => void) | null): void {
  gameUpdateHandler = fn;
}

/** Torna alla lobby del portale (la partita è una pagina a sé: serve una navigazione piena). */
function openPortal(path: string, notice?: string): void {
  window.location.assign(notice ? `${path}?avviso=${notice}` : path);
}

function applyError(ack: Ack<unknown> | undefined, fallbackMessage: string): void {
  if (!ack || !ack.ok) {
    useGameStore.setState({
      error: {
        code: ack && !ack.ok ? ack.code : 'ERROR',
        message: ack && !ack.ok ? ack.message : fallbackMessage,
      },
    });
  }
}

export function modalForPhase(game: GameView | null | undefined): PresentationModal | null {
  if (!game) return null;
  switch (game.phase) {
    case 'pending_purchase':
      return 'purchase';
    case 'auction':
      return 'auction';
    case 'pending_card':
      return 'card';
    case 'pending_debt':
      return 'debt';
    case 'game_over':
      return 'gameover';
    default:
      return null;
  }
}

export function buildLogEntries(
  events: GameEvent[],
  game: GameView | null,
  existing: LogEntry[] = [],
): LogEntry[] {
  const known = new Set(existing.map((l) => l.seq));
  const additions: LogEntry[] = [];
  for (const ev of events) {
    if (ev.type === 'CardRevealed') continue;
    if (known.has(ev.seq)) continue;
    known.add(ev.seq);
    additions.push({
      id: `${ev.seq}-${ev.type}`,
      seq: ev.seq,
      text: describeEvent(ev, game),
      ts: Date.now(),
      kind: ev.type,
    });
  }
  return [...existing, ...additions].slice(-200);
}

function emptyBundle(): TradeBundle {
  return { cash: 0, propertyIds: [], jailCards: 0 };
}

export function tradeDraftToView(draft: TradeDraftState | null, myId: string): TradeDraftView | null {
  if (!draft) return null;
  return {
    myId,
    targetId: draft.targetId,
    givePropertyIds: draft.give.propertyIds,
    receivePropertyIds: draft.receive.propertyIds,
    giveCash: draft.give.cash,
    receiveCash: draft.receive.cash,
    giveJailCards: draft.give.jailCards,
    receiveJailCards: draft.receive.jailCards,
  };
}

function stageSyncDraft(): void {
  const state = useGameStore.getState();
  getStage()?.setTradeDraft(tradeDraftToView(state.tradeDraft, state.myId));
}

function stageSyncSelected(): void {
  const state = useGameStore.getState();
  getStage()?.setSelectedTrade(state.selectedTradeId);
}

function resetLocalRoundState(): Partial<GameStoreState> {
  return {
    presentation: { busy: false, readyModal: null },
    presentedRoll: null,
    activeView: 'game',
    tradeDraft: null,
    selectedTradeId: null,
    selectedSpace: null,
    liveAnnouncement: '',
  };
}

function installHandlers(): void {
  if (handlersInstalled) return;
  handlersInstalled = true;
  const socket = getSocket();

  socket.on('connect', () => {
    const room = useGameStore.getState().room;
    useGameStore.setState({ connection: 'connected' });
    if (room) {
      // Rientro silenzioso nella stanza dopo una riconnessione.
      socket.emit('room:join', { code: room.code }, (res) => {
        if (!res.ok) {
          useGameStore.setState({ room: null, game: null });
          if (res.redirect) openPortal(res.redirect);
        }
      });
    }
  });

  socket.on('disconnect', () => {
    useGameStore.setState({ connection: 'reconnecting' });
  });

  socket.on('connect_error', () => {
    useGameStore.setState({ connection: 'reconnecting' });
  });

  socket.on('room:update', (room) => {
    useGameStore.setState((state) => ({
      room,
      game: room.game ?? (room.status === 'lobby' ? null : state.game),
      paused: room.paused,
    }));
  });

  socket.on('game:update', (payload) => {
    const game = payload.game;
    if (payload.reset) {
      const readyModal = modalForPhase(game);
      const log = buildLogEntries(payload.events, game, []);
      useGameStore.setState({
        game,
        presentation: { busy: false, readyModal },
        presentedRoll: game.lastRoll ?? null,
        log,
        tradeDraft: null,
        selectedTradeId: null,
        liveAnnouncement: '',
      });
      stageSyncDraft();
      stageSyncSelected();
    } else {
      const startsRoll = payload.events.some(
        (ev) => ev.type === 'DiceRolled' || ev.type === 'CardDiceRolled',
      );
      const prev = useGameStore.getState();
      const stillSelected =
        prev.selectedTradeId && game.trades.some((t) => t.id === prev.selectedTradeId)
          ? prev.selectedTradeId
          : null;
      const draftTarget = prev.tradeDraft
        ? game.players.find((p) => p.id === prev.tradeDraft!.targetId)
        : null;
      const keepDraft = Boolean(
        prev.tradeDraft &&
          draftTarget &&
          !draftTarget.bankrupt &&
          prev.tradeDraft.targetId !== prev.myId &&
          game.phase !== 'game_over' &&
          game.options,
      );
      useGameStore.setState((state) => ({
        game,
        presentation: { busy: true, readyModal: null },
        ...(startsRoll ? { presentedRoll: null } : {}),
        tradeDraft: keepDraft ? state.tradeDraft : null,
        selectedTradeId: stillSelected,
        liveAnnouncement: '',
        activeView: game.phase === 'game_over' ? 'game' : state.activeView,
      }));
      stageSyncDraft();
      stageSyncSelected();
    }
    if (gameUpdateHandler) gameUpdateHandler(payload);
  });

  socket.on('room:reaction', (reaction) => {
    if (!useGameStore.getState().reactionsOn) return;
    const id = ++reactionSeq;
    useGameStore.setState((s) => ({ reactions: [...s.reactions, { ...reaction, id }].slice(-4) }));
    window.setTimeout(() => {
      useGameStore.setState((s) => ({ reactions: s.reactions.filter((r) => r.id !== id) }));
    }, REACTION_VISIBLE_MS);
    if (reaction.kind === 'hop') getStage()?.nudgeToken(reaction.playerId, 'hop');
    else if (reaction.kind === 'bump' && reaction.targetId) getStage()?.nudgeToken(reaction.targetId, 'bump');
  });

  socket.on('room:kicked', (payload) => {
    rememberRoom(null);
    const portal = useGameStore.getState().room?.portal;
    if (portal) return openPortal(portal.returnPath, 'espulso');
    useGameStore.setState({
      ...resetLocalRoundState(),
      room: null,
      game: null,
      log: [],
      error: { code: 'KICKED', message: payload.reason || 'Sei stato rimosso dalla stanza.' },
    });
  });

  socket.on('room:closed', (payload) => {
    rememberRoom(null);
    const portal = useGameStore.getState().room?.portal;
    if (portal) return openPortal(portal.returnPath, payload.code === 'MOVED' ? 'spostato' : 'chiusa');
    useGameStore.setState({
      ...resetLocalRoundState(),
      room: null,
      game: null,
      log: [],
      error: { code: 'ROOM_CLOSED', message: payload.reason || 'La stanza è stata chiusa.' },
    });
  });

  socket.on('room:error', (payload) => {
    useGameStore.setState({ error: { code: payload.code, message: payload.message } });
  });
}

/**
 * Apre il socket SOLO dopo che la sessione HTTP è stata stabilita: il cookie `mono_sid`
 * deve essere presente nell'handshake, altrimenti il server creerebbe una sessione ospite
 * effimera diversa da quella di `/api/me` (room host e myId non coinciderebbero).
 */
async function openSocket(): Promise<void> {
  const socket = getSocket();
  installHandlers();
  if (socket.connected) return;
  if (!connectPromise) {
    connectPromise = new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        window.setTimeout(() => resolve(), 50);
      };
      socket.once('connect', finish);
      socket.once('connect_error', finish);
      socket.connect();
    }).finally(() => {
      connectPromise = null;
    });
  }
  await connectPromise;
}

async function ensureConnected(): Promise<void> {
  installHandlers();
  if (getSocket().connected) return;
  if (!useGameStore.getState().session) {
    await useGameStore.getState().refreshSession();
  }
  await openSocket();
}

const prefersReduced =
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const persisted = readPersistedSettings();
const initialThemeMode: ThemeMode =
  persisted.themeMode === 'light' || persisted.themeMode === 'dark' ? persisted.themeMode : 'auto';
applyThemeMode(initialThemeMode);
const initialCameraMode: CameraMode =
  persisted.cameraMode === 'dynamic' || persisted.cameraMode === 'free' || persisted.cameraMode === 'overview'
    ? persisted.cameraMode
    : isPhone()
      ? 'dynamic' // sul telefono il tabellone intero è piccolo: di base la camera segue l'azione
      : 'overview';
const initialAnimSpeed: AnimationSpeed =
  persisted.animSpeed === 0 || persisted.animSpeed === 2 ? persisted.animSpeed : 1;
const initialQuality =
  persisted.quality === 'low' || persisted.quality === 'medium' || persisted.quality === 'high' || persisted.quality === 'auto'
    ? persisted.quality
    : 'auto';

export const useGameStore = create<GameStoreState>((set, get) => ({
  connection: 'offline',
  session: null,
  room: null,
  game: null,
  myId: '',
  error: null,
  log: [],
  liveAnnouncement: '',
  presentation: { busy: false, readyModal: null },
  presentedRoll: null,
  animSpeed: initialAnimSpeed,
  quality: initialQuality,
  cameraMode: initialCameraMode,
  muted: persisted.muted === true,
  reducedMotion: persisted.reducedMotion === true || prefersReduced,
  themeMode: initialThemeMode,
  paused: false,
  reactionsOn: persisted.reactionsOn !== false,
  reactions: [],
  activeView: 'game',
  tradeDraft: null,
  selectedTradeId: null,
  selectedSpace: null,

  connect() {
    if (typeof window === 'undefined') return;
    if (get().connection === 'connected' || get().connection === 'connecting') return;
    set({ connection: 'connecting' });
    installHandlers();
    void (async () => {
      if (!get().session) await get().refreshSession();
      await openSocket();
    })();
  },

  async refreshSession() {
    if (sessionPromise) return sessionPromise;
    sessionPromise = (async () => {
      try {
        const res = await fetch('/api/me', { credentials: 'include' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const session = (await res.json()) as SessionInfo;
        set({ session, myId: session.playerId });
      } catch {
        // Il server potrebbe non essere ancora pronto: la connessione socket imposterà l'errore.
      } finally {
        sessionPromise = null;
      }
    })();
    return sessionPromise;
  },

  async createRoom(name, tokenId, settings) {
    set({ error: null });
    await ensureConnected();
    const input: RoomCreateInput = { name, tokenId, settings };
    await new Promise<void>((resolve) => {
      getSocket().emit('room:create', input, (res) => {
        applyError(res, 'Impossibile creare la stanza.');
        if (res.ok) rememberRoom(res.data.code);
        resolve();
      });
    });
  },

  async joinRoom(code, name, tokenId) {
    set({ error: null });
    await ensureConnected();
    const upper = code.trim().toUpperCase();
    await new Promise<void>((resolve) => {
      getSocket().emit('room:join', { code: upper, name, tokenId }, (res) => {
        if (!res.ok && res.redirect) return openPortal(res.redirect);
        applyError(res, 'Impossibile entrare nella stanza.');
        if (res.ok) rememberRoom(res.data?.code ?? upper);
        resolve();
      });
    });
  },

  exitRoom(goHome) {
    const portal = get().room?.portal;
    get().leaveRoom();
    if (portal) openPortal(portal.returnPath);
    else goHome();
  },

  leaveRoom() {
    const socket = getSocket();
    if (socket.connected) socket.emit('room:leave', () => undefined);
    rememberRoom(null);
    getStage()?.setTradeDraft(null);
    getStage()?.setSelectedTrade(null);
    set({
      ...resetLocalRoundState(),
      room: null,
      game: null,
      log: [],
      paused: false,
    });
  },

  updateSettings(patch) {
    getSocket().emit('room:updateSettings', { settings: patch }, (res) =>
      applyError(res, 'Impostazioni non valide.'),
    );
  },

  chooseToken(tokenId) {
    getSocket().emit('room:chooseToken', { tokenId }, (res) =>
      applyError(res, 'Pedina non disponibile.'),
    );
  },

  setReady(ready) {
    getSocket().emit('room:setReady', { ready }, (res) =>
      applyError(res, 'Impossibile aggiornare lo stato.'),
    );
  },

  kickPlayer(playerId) {
    getSocket().emit('room:kickPlayer', { playerId }, (res) =>
      applyError(res, 'Impossibile rimuovere il giocatore.'),
    );
  },

  startGame() {
    getSocket().emit('room:startGame', (res) => applyError(res, 'Impossibile avviare la partita.'));
  },

  addBot() {
    getSocket().emit('room:addBot', (res) => applyError(res, 'Impossibile aggiungere un bot.'));
  },

  async setAutopilot(playerId) {
    await ensureConnected();
    return await new Promise<Ack>((resolve) => {
      getSocket().emit('room:setAutopilot', { playerId }, (res) => {
        applyError(res, 'Impossibile far giocare un bot.');
        resolve(res);
      });
    });
  },

  react(input) {
    getSocket().emit('room:react', input, (res) => {
      // Troppo veloci: si ignora in silenzio, il pulsante ha già la sua pausa.
      if (!res.ok && res.code !== 'RATE_LIMITED') applyError(res, 'Impossibile inviare la reazione.');
    });
  },

  setReactionsOn(reactionsOn) {
    set({ reactionsOn, reactions: [] });
    persistSettings({ reactionsOn });
  },

  returnToLobby() {
    const portal = get().room?.portal;
    if (portal) return openPortal(portal.returnPath);
    getSocket().emit('room:returnToLobby', (res) =>
      applyError(res, 'Impossibile tornare alla lobby.'),
    );
    set({ ...resetLocalRoundState(), log: [] });
  },

  setPaused(paused) {
    getSocket().emit('room:pause', { paused }, (res) =>
      applyError(res, 'Impossibile mettere in pausa.'),
    );
  },

  async withdraw(playerId) {
    await ensureConnected();
    return await new Promise<Ack>((resolve) => {
      getSocket().emit('game:withdraw', { playerId }, (res) => {
        applyError(res, 'Impossibile completare il ritiro.');
        resolve(res);
      });
    });
  },

  async sendCommand(command) {
    if (get().presentation.busy) {
      const ack: Ack = {
        ok: false,
        code: 'ANIMATING',
        message: 'Attendi la fine dell’animazione.',
      };
      return ack;
    }
    await ensureConnected();
    return await new Promise<Ack>((resolve) => {
      getSocket().emit('game:command', { command }, (res) => {
        applyError(res, 'Azione non valida.');
        resolve(res);
      });
    });
  },

  setAnimSpeed(speed) {
    set({ animSpeed: speed });
    persistSettings({ animSpeed: speed });
  },
  setQuality(quality) {
    set({ quality });
    persistSettings({ quality });
  },
  setCameraMode(mode) {
    set({ cameraMode: mode });
    persistSettings({ cameraMode: mode });
    getStage()?.setCameraMode(mode);
  },
  applyCameraPreset(preset) {
    // Una vista scelta a mano resta ferma dov'è; la panoramica torna invece gestita dalla scena.
    if (preset === 'myToken') get().setCameraMode('free');
    void getStage()?.userCameraPreset(preset);
    if (preset === 'overview') get().setCameraMode('overview');
  },
  setMuted(muted) {
    set({ muted });
    persistSettings({ muted });
  },
  setThemeMode(themeMode) {
    applyThemeMode(themeMode);
    set({ themeMode });
    persistSettings({ themeMode });
  },
  setReducedMotion(reducedMotion) {
    set({ reducedMotion });
    persistSettings({ reducedMotion });
  },
  clearError() {
    set({ error: null });
  },
  clearLog() {
    set({ log: [] });
  },

  selectSpace(space) {
    set({ selectedSpace: space });
  },

  setActiveView(view) {
    const prev = get().activeView;
    if (view !== 'game') set({ selectedSpace: null });
    if (view !== 'trade' && prev === 'trade') {
      getStage()?.setTradeDraft(null);
      getStage()?.setSelectedTrade(null);
      set({ activeView: view, tradeDraft: null, selectedTradeId: null });
      return;
    }
    set({ activeView: view });
  },

  /* ------------------------------ presentazione ------------------------------ */

  presentationBusy() {
    set({ presentation: { busy: true, readyModal: null }, liveAnnouncement: '' });
  },

  presentationEvent(event) {
    if (event.type === 'CardRevealed') return;
    const state = get();
    const log = buildLogEntries([event], state.game, state.log);
    const text = log.length ? log[log.length - 1]!.text : '';
    let selectedTradeId = state.selectedTradeId;
    if (
      selectedTradeId &&
      (event.type === 'TradeAccepted' ||
        event.type === 'TradeDeclined' ||
        event.type === 'TradeCancelled') &&
      event.tradeId === selectedTradeId
    ) {
      selectedTradeId = null;
      getStage()?.setSelectedTrade(null);
    }
    set({ log, liveAnnouncement: text, selectedTradeId });
  },

  presentationRoll(event) {
    if (event.type !== 'DiceRolled') return;
    const roll: DiceRoll = {
      dice: [event.dice[0], event.dice[1]],
      total: event.total,
      doubles: event.doubles,
    };
    set({ presentedRoll: roll });
  },

  presentationModal(modal, _seq) {
    const state = get();
    // Chi guarda può essere indietro con le animazioni: un prompt già superato dalla partita non si
    // apre (la barra resterebbe bloccata su «Azione in corso…»); la coda prosegue fino a onIdle.
    if (modal !== modalForPhase(state.game)) return;
    let announcement = state.liveAnnouncement;
    if (modal === 'card' && state.game?.pendingCard) {
      const pc = state.game.pendingCard;
      const drawer = state.game.players.find((p) => p.id === pc.playerId);
      const name = drawer?.name ?? 'Un giocatore';
      const card = `Carta ${pc.deck === 'chance' ? 'Probabilità' : 'Imprevisti'}: ${pc.text}`;
      if (!pc.text) announcement = `${name} sta pescando una carta.`;
      else announcement = pc.playerId === state.myId ? card : `${name} ha pescato. ${card}`;
    }
    set({
      presentation: { busy: false, readyModal: modal },
      liveAnnouncement: announcement,
    });
  },

  presentationIdle(_seq) {
    set((state) => ({
      presentation: {
        busy: false,
        // Dopo eventi che aggiornano un prompt già aperto (es. BidPlaced/BidPassed in asta)
        // la regia non riemette onModalReady: il prompt giusto è sempre quello della fase corrente.
        readyModal: modalForPhase(state.game),
      },
    }));
  },

  /* --------------------------------- scambio --------------------------------- */

  startTradeDraft(targetId) {
    const state = get();
    const game = state.game;
    if (!game || game.phase === 'game_over') return;
    const target = game.players.find((p) => p.id === targetId && !p.bankrupt && p.id !== state.myId);
    if (!target) return;
    const draft: TradeDraftState = { targetId, give: emptyBundle(), receive: emptyBundle() };
    set({ tradeDraft: draft, selectedTradeId: null, selectedSpace: null, activeView: 'trade', error: null });
    getStage()?.setSelectedTrade(null);
    getStage()?.setTradeDraft(tradeDraftToView(draft, state.myId));
  },

  cancelTradeDraft() {
    set((state) => ({
      tradeDraft: null,
      activeView: state.activeView === 'trade' ? 'game' : state.activeView,
    }));
    getStage()?.setTradeDraft(null);
  },

  toggleTradeProperty(side, spaceIndex) {
    const state = get();
    const draft = state.tradeDraft;
    const game = state.game;
    if (!draft || !game) return;
    const prop = game.properties[spaceIndex];
    if (!prop) return;
    const ownerId = side === 'give' ? state.myId : draft.targetId;
    if (prop.owner !== ownerId) return;
    const bundle = draft[side];
    const has = bundle.propertyIds.includes(spaceIndex);
    const propertyIds = has
      ? bundle.propertyIds.filter((id) => id !== spaceIndex)
      : [...bundle.propertyIds, spaceIndex];
    const nextDraft: TradeDraftState = {
      ...draft,
      [side]: { ...bundle, propertyIds },
    };
    set({ tradeDraft: nextDraft, error: null });
    stageSyncDraft();
  },

  setTradeCash(side, amount) {
    const state = get();
    const draft = state.tradeDraft;
    const game = state.game;
    if (!draft || !game) return;
    const ownerId = side === 'give' ? state.myId : draft.targetId;
    const owner = game.players.find((p) => p.id === ownerId);
    const max = Math.max(0, owner?.cash ?? 0);
    const clamped = Math.max(0, Math.min(max, Math.round(Number.isFinite(amount) ? amount : 0)));
    const nextDraft: TradeDraftState = {
      ...draft,
      [side]: { ...draft[side], cash: clamped },
    };
    set({ tradeDraft: nextDraft, error: null });
    stageSyncDraft();
  },

  setTradeJailCards(side, value) {
    const state = get();
    const draft = state.tradeDraft;
    const game = state.game;
    if (!draft || !game) return;
    const ownerId = side === 'give' ? state.myId : draft.targetId;
    const owner = game.players.find((p) => p.id === ownerId);
    const available = (owner?.jailCards.chance ?? 0) + (owner?.jailCards.community ?? 0);
    const clamped = Math.max(0, Math.min(available, Math.round(Number.isFinite(value) ? value : 0)));
    const nextDraft: TradeDraftState = {
      ...draft,
      [side]: { ...draft[side], jailCards: clamped },
    };
    set({ tradeDraft: nextDraft, error: null });
    stageSyncDraft();
  },

  handleTradeAction(action) {
    switch (action.type) {
      case 'toggleProperty':
        get().toggleTradeProperty(action.side, action.spaceIndex);
        break;
      case 'setCash':
        get().setTradeCash(action.side, action.amount);
        break;
      case 'setJailCards':
        get().setTradeJailCards(action.side, action.value);
        break;
    }
  },

  async sendTradeDraft() {
    const state = get();
    const draft = state.tradeDraft;
    if (!draft) {
      return { ok: false, code: 'NO_DRAFT', message: 'Nessuna proposta di scambio in preparazione.' };
    }
    const empty = (b: TradeBundle) => b.cash === 0 && b.propertyIds.length === 0 && b.jailCards === 0;
    if (empty(draft.give) && empty(draft.receive)) {
      set({ error: { code: 'INVALID_TRADE', message: 'Aggiungi almeno una proprietà, del denaro o una carta allo scambio.' } });
      return { ok: false, code: 'INVALID_TRADE', message: 'Aggiungi almeno una proprietà, del denaro o una carta allo scambio.' };
    }
    const ack = await get().sendCommand({
      type: 'PROPOSE_TRADE',
      toPlayerId: draft.targetId,
      give: draft.give,
      receive: draft.receive,
    });
    if (ack.ok) {
      getStage()?.setTradeDraft(null);
      set({ tradeDraft: null, activeView: 'game' });
    }
    return ack;
  },

  selectTrade(tradeId) {
    set({ selectedTradeId: tradeId });
    getStage()?.setSelectedTrade(tradeId);
  },

  async respondTrade(tradeId, accept) {
    const ack = await get().sendCommand({ type: 'RESPOND_TRADE', tradeId, accept });
    if (ack.ok) {
      if (get().selectedTradeId === tradeId) {
        set({ selectedTradeId: null });
        getStage()?.setSelectedTrade(null);
      }
    }
    return ack;
  },

  async cancelTrade(tradeId) {
    const ack = await get().sendCommand({ type: 'CANCEL_TRADE', tradeId });
    if (ack.ok && get().selectedTradeId === tradeId) {
      set({ selectedTradeId: null });
      getStage()?.setSelectedTrade(null);
    }
    return ack;
  },
}));

/** Helper per A9: tema corrente derivato dalla stanza/partita. */
export function currentThemeId(state: Pick<GameStoreState, 'room' | 'game'>): ThemeId {
  return state.room?.settings.themeId ?? state.game?.themeId ?? 'classic';
}

/** Offerte aperte ordinate: prima quelle in arrivo, poi quelle inviate. */
export function sortedTrades(trades: TradeOffer[], myId: string): TradeOffer[] {
  return [...trades].sort((a, b) => {
    const ai = a.toPlayerId === myId ? 0 : 1;
    const bi = b.toPlayerId === myId ? 0 : 1;
    return ai - bi;
  });
}
