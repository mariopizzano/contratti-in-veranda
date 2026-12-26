import type {
  AnimationDirector,
  AnimationSpeed,
  CameraMode,
  CardDiceRolledEvent,
  CardRevealedEvent,
  DiceRolledEvent,
  DirectorOptions,
  GameEvent,
  GameUpdatePayload,
  GameView,
  MoveReason,
  PresentationCallbacks,
  PresentationModal,
  StageApi,
} from '@monopoly/protocol';
import { audio, type SfxName } from '../audio';
import { getStage } from '../stageBridge';

/**
 * Regia delle animazioni (agente A8).
 *
 * Traduce i GameEvent in chiamate ordinate a StageApi. La coda è lavorata da un
 * solo worker sequenziale; reset, clear e modalità istantanea incrementano un
 * "generation token" che invalida il worker in corso (le sue await successive
 * vengono ignorate).
 *
 * Callback di presentazione (per HUD/registro/dadi):
 * - onBusy all'inizio di ogni update non-reset;
 * - onEventPresented dopo l'animazione di ogni evento (CardDrawn+CardRevealed in ordine);
 * - onRollSettled dopo che i dadi si sono fermati, prima del movimento;
 * - onModalReady quando il prompt di fase è pronto (dopo le animazioni che lo precedono);
 * - onIdle quando la coda si svuota (lo store mantiene eventualmente readyModal).
 */

/** Pause base in ms (a speed 2 vengono dimezzate, in istantaneo saltate). */
const PAUSE = {
  micro: 50,
  short: 150,
  brief: 300,
} as const;

/** Tempo minimo di lettura (ms) della carta altrui, anche se chi l'ha pescata conferma subito. */
const CARD_READ_MS = 4000;

const FOCUS_LONG_CARD_PATH = 12;
const RESET_CAMERA_MS = 1200;

interface QueueItem {
  event: GameEvent;
  game: GameView;
}

interface ItemContext {
  readonly stage: StageApi | null;
  active(): boolean;
  /** Invoca un metodo async dello stage e attende; false se nel frattempo annullato. */
  call(fn: (stage: StageApi) => Promise<void> | void): Promise<boolean>;
  /** Invoca un metodo sincrono dello stage; false se annullato. */
  sync(fn: (stage: StageApi) => void): boolean;
  /** Pausa di regia; false se annullata. */
  pause(ms: number): Promise<boolean>;
}

type PresentationSignal =
  | { kind: 'presented'; event: GameEvent }
  | { kind: 'rollSettled'; event: DiceRolledEvent | CardDiceRolledEvent }
  | { kind: 'modal'; modal: PresentationModal; seq: number };

function normalizeSpeed(speed: unknown): AnimationSpeed {
  return speed === 0 || speed === 2 ? speed : 1;
}

function normalizeCameraMode(mode: unknown): CameraMode {
  return mode === 'overview' || mode === 'dynamic' || mode === 'free' ? mode : 'overview';
}

/** Prompt/modale pronto per una data fase (stessa mappatura di modalForPhase nello store). */
function modalForPhase(phase: GameView['phase'] | null | undefined): PresentationModal | null {
  switch (phase) {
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

function warn(label: string, err: unknown): void {
  console.warn(`[director] ${label}:`, err);
}

export function createDirector(options?: Partial<DirectorOptions>): AnimationDirector {
  const opts = {
    speed: normalizeSpeed(options?.speed),
    reducedMotion: Boolean(options?.reducedMotion),
    muted: Boolean(options?.muted),
    cameraMode: normalizeCameraMode(options?.cameraMode),
  };
  const callbacks: PresentationCallbacks = options?.callbacks ?? {};

  let disposed = false;
  let generation = 0;
  let queue: QueueItem[] = [];
  let activeWorker = false;
  let currentWorkerId = 0;
  let workerSeq = 0;
  let currentItem: QueueItem | null = null;
  let lastGame: GameView | null = null;
  let lastSeq = 0;
  let batchHasModal = false;
  let idleResolvers: Array<() => void> = [];

  /** Contratto attualmente aperto nello slot di lettura (per evitare closeDeed inutili). */
  let deedOpen = false;
  let deedSpace: number | null = null;
  /** Istante in cui è comparsa la faccia della carta pescata; null se nessuna carta è scoperta. */
  let cardFaceAt: number | null = null;

  let pauseTimer: ReturnType<typeof setTimeout> | null = null;
  let pauseCancel: (() => void) | null = null;

  // Ultimi valori inviati allo stage corrente (per configurare uno stage appena registrato).
  let cfgStage: StageApi | null = null;
  let cfgSpeed: AnimationSpeed | null = null;
  let cfgCamera: CameraMode | null = null;

  try {
    audio.setMuted(opts.muted);
  } catch (err) {
    warn('audio', err);
  }

  /* ------------------------------ callback ------------------------------ */

  function emitBusy(): void {
    if (!callbacks.onBusy) return;
    try {
      callbacks.onBusy();
    } catch (err) {
      warn('onBusy', err);
    }
  }

  function emitPresented(event: GameEvent): void {
    if (!callbacks.onEventPresented) return;
    try {
      callbacks.onEventPresented(event);
    } catch (err) {
      warn('onEventPresented', err);
    }
  }

  function emitRollSettled(event: DiceRolledEvent | CardDiceRolledEvent): void {
    if (!callbacks.onRollSettled) return;
    try {
      callbacks.onRollSettled(event);
    } catch (err) {
      warn('onRollSettled', err);
    }
  }

  function emitModal(modal: PresentationModal, seq: number): void {
    batchHasModal = true;
    if (!callbacks.onModalReady) return;
    try {
      callbacks.onModalReady(modal, seq);
    } catch (err) {
      warn('onModalReady', err);
    }
  }

  function emitIdle(seq: number): void {
    if (!callbacks.onIdle) return;
    try {
      callbacks.onIdle(seq);
    } catch (err) {
      warn('onIdle', err);
    }
  }

  /* ------------------------------ utilità ------------------------------ */

  function isInstant(): boolean {
    return opts.reducedMotion || opts.speed === 0;
  }

  function effectiveSpeed(): AnimationSpeed {
    return isInstant() ? 0 : opts.speed;
  }

  function playSfx(name: SfxName): void {
    if (opts.muted) return;
    try {
      audio.play(name);
    } catch (err) {
      warn('audio', err);
    }
  }

  function pushStageOptions(stage: StageApi | null, forceSpeed = false, forceCamera = false): void {
    if (!stage) return;
    if (cfgStage !== stage) {
      cfgStage = stage;
      cfgSpeed = null;
      cfgCamera = null;
      // Un nuovo stage parte senza contratto aperto nello slot di lettura.
      deedOpen = false;
      deedSpace = null;
    }
    const speed = effectiveSpeed();
    if (forceSpeed || cfgSpeed !== speed) {
      cfgSpeed = speed;
      try {
        stage.setAnimationSpeed(speed);
      } catch (err) {
        warn('setAnimationSpeed', err);
      }
    }
    if (forceCamera || cfgCamera !== opts.cameraMode) {
      cfgCamera = opts.cameraMode;
      try {
        stage.setCameraMode(opts.cameraMode);
      } catch (err) {
        warn('setCameraMode', err);
      }
    }
  }

  /** In 'dynamic' torna alla panoramica a fine batch (fire-and-forget, dopo onIdle). */
  function fireResetCamera(): void {
    if (opts.cameraMode !== 'dynamic') return;
    const stage = getStage();
    if (!stage) return;
    try {
      const pending = stage.resetCamera(RESET_CAMERA_MS);
      if (pending && typeof pending.catch === 'function') {
        void pending.catch((err) => warn('resetCamera', err));
      }
    } catch (err) {
      warn('resetCamera', err);
    }
  }

  function resolveIdleIfNeeded(): void {
    if (!isIdle()) return;
    if (idleResolvers.length === 0) return;
    const pending = idleResolvers;
    idleResolvers = [];
    for (const resolve of pending) resolve();
  }

  function cancelPause(): void {
    const cancel = pauseCancel;
    pauseCancel = null;
    if (pauseTimer !== null) {
      clearTimeout(pauseTimer);
      pauseTimer = null;
    }
    if (cancel) cancel();
  }

  function waitPause(ms: number): Promise<boolean> {
    const factor = opts.speed === 2 ? 0.5 : 1;
    const duration = Math.max(0, ms * factor);
    if (duration <= 0) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = (completed: boolean) => {
        if (settled) return;
        settled = true;
        if (timer !== null && pauseTimer === timer) {
          pauseTimer = null;
          pauseCancel = null;
        }
        resolve(completed);
      };
      timer = setTimeout(() => finish(true), duration);
      pauseTimer = timer;
      pauseCancel = () => {
        if (timer !== null) clearTimeout(timer);
        finish(false);
      };
    });
  }

  /** Invalida il worker corrente, svuota la coda e sblocca whenIdle(). */
  function cancelAll(): void {
    generation += 1;
    queue = [];
    currentItem = null;
    currentWorkerId = 0;
    activeWorker = false;
    cancelPause();
    resolveIdleIfNeeded();
  }

  /**
   * Senza animazioni (rientro in partita, velocità istantanea, movimento ridotto) la carta pescata
   * non passa da CardDrawn: va comunque mostrata, e tolta quando è stata risolta.
   */
  function showPendingCard(stage: StageApi, game: GameView): void {
    const card = game.phase === 'pending_card' ? game.pendingCard : null;
    try {
      if (card?.cardId) {
        cardFaceAt = Date.now();
        void Promise.resolve(stage.presentCard?.(card.deck, true, card.cardId)).catch((err) =>
          warn('presentCard', err),
        );
      } else if (cardFaceAt !== null) {
        cardFaceAt = null;
        void Promise.resolve(stage.dismissCard?.()).catch((err) => warn('dismissCard', err));
      }
    } catch (err) {
      warn('presentCard', err);
    }
  }

  function applyFinalState(
    game: GameView,
    behavior: { dismissCard?: boolean; closeDeed?: boolean } = {},
  ): void {
    const stage = getStage();
    if (!stage) {
      if (behavior.closeDeed) {
        deedOpen = false;
        deedSpace = null;
      }
      return;
    }
    if (behavior.dismissCard) {
      try {
        const maybe = stage.dismissCard?.();
        if (maybe && typeof (maybe as Promise<void>).catch === 'function') {
          void (maybe as Promise<void>).catch((err) => warn('dismissCard', err));
        }
      } catch (err) {
        warn('dismissCard', err);
      }
    }
    if (behavior.closeDeed && deedOpen) {
      deedOpen = false;
      deedSpace = null;
      try {
        const maybe = stage.closeDeed?.();
        if (maybe && typeof (maybe as Promise<void>).catch === 'function') {
          void (maybe as Promise<void>).catch((err) => warn('closeDeed', err));
        }
      } catch (err) {
        warn('closeDeed', err);
      }
    }
    try {
      stage.sync(game);
    } catch (err) {
      warn('sync', err);
    }
    showPendingCard(stage, game);
    try {
      stage.setSceneMode(game.phase === 'game_over' ? 'gameover' : 'playing');
    } catch (err) {
      warn('setSceneMode', err);
    }
  }

  /**
   * Passando a modalità istantanea durante un'animazione: annulla il worker,
   * segnala come presentati gli eventi rimasti in coda e sincronizza lo stato finale.
   */
  function flushForInstant(): void {
    if (queue.length === 0 && !activeWorker) return;
    const pending: QueueItem[] = [];
    if (currentItem) pending.push(currentItem);
    for (const item of queue) pending.push(item);
    cancelAll();
    const game = lastGame;
    if (!game) return;
    for (const item of pending) {
      emitPresented(item.event);
      if (item.event.type === 'DiceRolled' || item.event.type === 'CardDiceRolled') {
        emitRollSettled(item.event);
      }
    }
    batchHasModal = false;
    applyFinalState(game, { dismissCard: true, closeDeed: true });
    const modal = modalForPhase(game.phase);
    if (modal) {
      emitModal(modal, game.seq);
    } else {
      emitIdle(game.seq);
      fireResetCamera();
    }
    resolveIdleIfNeeded();
  }

  /** Fine naturale della coda animata: onIdle sempre, reset camera solo in dynamic e senza modale. */
  function finishAnimatedBatch(): void {
    if (disposed) return;
    const hasModal = batchHasModal;
    batchHasModal = false;
    const seq = lastGame ? lastGame.seq : lastSeq;
    emitIdle(seq);
    if (!hasModal) fireResetCamera();
    resolveIdleIfNeeded();
  }

  /* --------------------------- contesto per item --------------------------- */

  function createContext(workerId: number, gen: number): ItemContext {
    const stage = getStage();
    const isAborted = (): boolean =>
      disposed || gen !== generation || workerId !== currentWorkerId || getStage() !== stage;

    return {
      stage,
      active: () => !isAborted(),
      async call(fn) {
        if (isAborted()) return false;
        if (!stage) return true;
        try {
          await fn(stage);
        } catch (err) {
          warn('stage call failed', err);
        }
        return !isAborted();
      },
      sync(fn) {
        if (isAborted()) return false;
        if (stage) {
          try {
            fn(stage);
          } catch (err) {
            warn('stage call failed', err);
          }
        }
        return !isAborted();
      },
      async pause(ms) {
        if (isAborted()) return false;
        if (!stage || isInstant()) return true;
        await waitPause(ms);
        return !isAborted();
      },
    };
  }

  async function ensureDeedOpen(ctx: ItemContext, spaceIndex: number): Promise<boolean> {
    if (deedOpen && deedSpace === spaceIndex) return true;
    if (!(await ctx.call((stage) => stage.openDeed(spaceIndex)))) return false;
    deedOpen = true;
    deedSpace = spaceIndex;
    return true;
  }

  async function ensureDeedClosed(ctx: ItemContext): Promise<boolean> {
    if (!deedOpen) return true;
    if (!(await ctx.call((stage) => stage.closeDeed()))) return false;
    deedOpen = false;
    deedSpace = null;
    return true;
  }

  /* ----------------------------- eventi → scena ---------------------------- */

  async function animateEvent(
    item: QueueItem,
    ctx: ItemContext,
  ): Promise<PresentationSignal[] | null> {
    const { event, game } = item;
    const present = (): PresentationSignal => ({ kind: 'presented', event });

    switch (event.type) {
      case 'GameStarted': {
        ctx.sync((stage) => stage.setSceneMode('playing'));
        ctx.sync((stage) => stage.sync(game));
        if (!(await ctx.call((stage) => stage.resetCamera()))) return null;
        return [present()];
      }

      case 'TurnStarted': {
        if (!(await ctx.pause(PAUSE.micro))) return null;
        return [present()];
      }

      case 'DiceRolled': {
        if (!(await ctx.call((stage) => stage.focusDice()))) return null;
        if (
          !(await ctx.call((stage) =>
            stage.rollDice(event.dice, event.playerId, { inJail: event.inJail }),
          ))
        ) {
          return null;
        }
        // Dadi fermi: prima l'evento va nel registro, poi il risultato è "settled",
        // infine il worker proseguirà con TokenMoved / eventi successivi.
        return [present(), { kind: 'rollSettled', event }];
      }

      case 'TokenMoved': {
        if (!Array.isArray(event.path) || event.path.length === 0) return [present()];
        const reason: MoveReason = event.reason;
        const longCardPath = reason === 'card' && event.path.length > FOCUS_LONG_CARD_PATH;

        if (longCardPath) {
          if (!(await ctx.call((stage) => stage.focusSpace(event.to)))) return null;
          playSfx('step');
          if (!(await ctx.call((stage) => stage.teleportToken(event.playerId, event.to, { reason })))) {
            return null;
          }
        } else {
          // Per le carte (e i passi indietro da carta) inquadra prima la destinazione;
          // per i dadi niente focus a ogni passo.
          if (reason === 'card' || reason === 'goBack') {
            if (!(await ctx.call((stage) => stage.focusSpace(event.to)))) return null;
          }
          playSfx('step');
          const moved = await ctx.call((stage) =>
            stage.moveToken(event.playerId, event.path, { salary: event.salary, reason }),
          );
          if (!moved) return null;
        }

        if (event.salary > 0) {
          playSfx('cash');
          if (!(await ctx.call((stage) => stage.flyMoney('bank', event.playerId, event.salary)))) {
            return null;
          }
        }
        return [present()];
      }

      case 'Jailed': {
        if (!(await ctx.call((stage) => stage.focusPlayer(event.playerId)))) return null;
        playSfx('jail');
        if (
          !(await ctx.call((stage) =>
            stage.teleportToken(event.playerId, 10, { reason: 'goToJail' }),
          ))
        ) {
          return null;
        }
        return [present()];
      }

      case 'JailRelease': {
        playSfx(event.method === 'card' ? 'card' : 'click');
        if (!(await ctx.call((stage) => stage.focusPlayer(event.playerId)))) return null;
        return [present()];
      }

      case 'RentCharged': {
        if (!(await ctx.call((stage) => stage.focusSpace(event.spaceIndex)))) return null;
        if (!(await ctx.pause(PAUSE.brief))) return null;
        return [present()];
      }

      case 'MoneyTransferred': {
        if (event.amount <= 0) return [present()];
        playSfx('cash');
        if (!(await ctx.call((stage) => stage.flyMoney(event.from, event.to, event.amount)))) {
          return null;
        }
        return [present()];
      }

      case 'PropertyOffered': {
        if (!(await ctx.call((stage) => stage.focusSpace(event.spaceIndex)))) return null;
        if (!(await ctx.pause(PAUSE.brief))) return null;
        if (!(await ensureDeedOpen(ctx, event.spaceIndex))) return null;
        return [present(), { kind: 'modal', modal: 'purchase', seq: event.seq }];
      }

      case 'PropertyBought': {
        // Il contratto già aperto non si chiude per riapparire: scivola di lato e lascia libero il centro.
        playSfx('card');
        if (!(await ctx.call((stage) => stage.showDeed(event.spaceIndex, event.playerId)))) {
          return null;
        }
        deedOpen = false;
        deedSpace = null;
        return [present()];
      }

      case 'AuctionStarted': {
        if (!(await ctx.call((stage) => stage.focusSpace(event.spaceIndex)))) return null;
        if (!(await ctx.pause(PAUSE.brief))) return null;
        if (!(await ensureDeedOpen(ctx, event.spaceIndex))) return null;
        return [present(), { kind: 'modal', modal: 'auction', seq: event.seq }];
      }

      case 'BidPlaced':
      case 'BidPassed': {
        if (!(await ctx.pause(PAUSE.short))) return null;
        return [present()];
      }

      case 'AuctionEnded': {
        if (!(await ctx.pause(PAUSE.brief))) return null;
        if (event.winnerId === null) {
          // Asta senza vincitore: il contratto torna al mazzo/board.
          // Con un vincitore lo chiuderà il PropertyBought che segue.
          if (!(await ensureDeedClosed(ctx))) return null;
        }
        return [present()];
      }

      case 'CardDrawn': {
        // La faccia arriva col CardRevealed dello stesso giocatore e mazzo, subito dopo
        // in coda; se manca si mostra il dorso.
        let reveal: CardRevealedEvent | null = null;
        const next = queue[0];
        if (
          next &&
          next.event.type === 'CardRevealed' &&
          next.event.playerId === event.playerId &&
          next.event.deck === event.deck
        ) {
          reveal = next.event;
          queue.shift();
        }

        playSfx('card');
        if (!(await ctx.call((stage) => stage.focusDeck(event.deck)))) return null;
        if (reveal) {
          const cardId = reveal.cardId;
          if (
            !(await ctx.call((stage) => stage.presentCard(event.deck, true, cardId)))
          ) {
            return null;
          }
          cardFaceAt = Date.now();
        } else {
          if (!(await ctx.call((stage) => stage.presentCard(event.deck, false, null)))) {
            return null;
          }
        }
        const signals: PresentationSignal[] = [present()];
        if (reveal) signals.push({ kind: 'presented', event: reveal });
        signals.push({
          kind: 'modal',
          modal: 'card',
          seq: reveal ? Math.max(event.seq, reveal.seq) : event.seq,
        });
        return signals;
      }

      case 'CardRevealed': {
        // CardRevealed trovato da solo (senza CardDrawn precedente).
        playSfx('card');
        if (!(await ctx.call((stage) => stage.focusDeck(event.deck)))) return null;
        if (!(await ctx.call((stage) => stage.presentCard(event.deck, true, event.cardId)))) {
          return null;
        }
        cardFaceAt = Date.now();
        return [present(), { kind: 'modal', modal: 'card', seq: event.seq }];
      }

      case 'CardResolved': {
        // Tutti devono poter leggere: chi non ha pescato vede la carta per un tempo minimo.
        const faceAt = cardFaceAt;
        cardFaceAt = null;
        if (faceAt !== null && options?.isViewer && !options.isViewer(event.playerId)) {
          const left = CARD_READ_MS - (Date.now() - faceAt);
          if (left > 0 && !(await ctx.pause(left))) return null;
        }
        playSfx('card');
        if (!(await ctx.call((stage) => stage.dismissCard()))) return null;
        if (!(await ctx.call((stage) => stage.focusPlayer(event.playerId)))) return null;
        if (!(await ctx.pause(PAUSE.brief))) return null;
        return [present()];
      }

      case 'CardDiceRolled': {
        if (!(await ctx.call((stage) => stage.focusDice()))) return null;
        if (!(await ctx.call((stage) => stage.rollDice(event.dice, event.playerId)))) return null;
        return [present(), { kind: 'rollSettled', event }];
      }

      case 'BuildingBuilt': {
        if (!(await ctx.call((stage) => stage.focusSpace(event.spaceIndex)))) return null;
        playSfx('build');
        if (!(await ctx.call((stage) => stage.dropBuilding(event.spaceIndex, event.level)))) {
          return null;
        }
        return [present()];
      }

      case 'BuildingSold': {
        if (!(await ctx.call((stage) => stage.focusSpace(event.spaceIndex)))) return null;
        playSfx('sell');
        if (!(await ctx.call((stage) => stage.removeBuilding(event.spaceIndex, event.level)))) {
          return null;
        }
        return [present()];
      }

      case 'PropertyMortgaged':
      case 'PropertyUnmortgaged': {
        if (!(await ctx.call((stage) => stage.focusSpace(event.spaceIndex)))) return null;
        if (!(await ctx.pause(PAUSE.short))) return null;
        return [present()];
      }

      case 'RepairsAssessed': {
        if (!(await ctx.call((stage) => stage.focusPlayer(event.playerId)))) return null;
        if (!(await ctx.pause(PAUSE.brief))) return null;
        return [present()];
      }

      case 'TradeProposed': {
        if (!(await ctx.pause(PAUSE.short))) return null;
        return [present()];
      }

      case 'TradeAccepted': {
        if (!(await ctx.call((stage) => stage.focusPlayer(event.fromPlayerId)))) return null;
        if (!(await ctx.call((stage) => stage.focusPlayer(event.toPlayerId)))) return null;
        if (!(await ctx.pause(PAUSE.short))) return null;
        return [present()];
      }

      case 'TradeDeclined':
      case 'TradeCancelled': {
        if (!(await ctx.pause(PAUSE.short))) return null;
        return [present()];
      }

      case 'DebtStarted': {
        if (!(await ctx.call((stage) => stage.focusPlayer(event.debtorId)))) return null;
        if (!(await ctx.pause(PAUSE.brief))) return null;
        return [present(), { kind: 'modal', modal: 'debt', seq: event.seq }];
      }

      case 'DebtPaid': {
        if (!(await ctx.pause(PAUSE.short))) return null;
        return [present()];
      }

      case 'Bankrupt': {
        if (!(await ctx.call((stage) => stage.focusPlayer(event.playerId)))) return null;
        playSfx('bankrupt');
        if (!(await ctx.call((stage) => stage.vanishToken(event.playerId)))) return null;
        return [present()];
      }

      case 'TurnEnded': {
        if (!(await ctx.pause(PAUSE.micro))) return null;
        return [present()];
      }

      case 'GameEnded': {
        playSfx('win');
        ctx.sync((stage) => stage.setSceneMode('gameover'));
        if (!(await ctx.call((stage) => stage.celebrate(event.winnerId)))) return null;
        return [present(), { kind: 'modal', modal: 'gameover', seq: event.seq }];
      }

      default: {
        // Evento sconosciuto: ignorato senza crash (nessuna animazione, ma resta nel registro).
        return [present()];
      }
    }
  }

  function applySignals(signals: PresentationSignal[], gen: number): void {
    for (const signal of signals) {
      if (disposed || gen !== generation) return;
      if (signal.kind === 'presented') emitPresented(signal.event);
      else if (signal.kind === 'rollSettled') emitRollSettled(signal.event);
      else emitModal(signal.modal, signal.seq);
    }
  }

  /* -------------------------------- worker -------------------------------- */

  async function runWorker(workerId: number, gen: number): Promise<void> {
    try {
      for (;;) {
        if (disposed || gen !== generation || workerId !== currentWorkerId) return;
        const item = queue.shift();
        if (!item) break;
        currentItem = item;
        const ctx = createContext(workerId, gen);
        let signals: PresentationSignal[] | null = null;
        let failed = false;
        try {
          signals = await animateEvent(item, ctx);
        } catch (err) {
          failed = true;
          warn('handler error', err);
        }
        if (currentItem === item) currentItem = null;
        if (ctx.active()) {
          if (signals) applySignals(signals, gen);
          else if (failed) applySignals([{ kind: 'presented', event: item.event }], gen);
        }
      }
    } finally {
      if (workerId === currentWorkerId) {
        activeWorker = false;
        if (!disposed && gen === generation) {
          if (queue.length > 0 && !isInstant()) {
            kickWorker();
          } else if (queue.length === 0) {
            finishAnimatedBatch();
          } else {
            resolveIdleIfNeeded();
          }
        } else {
          resolveIdleIfNeeded();
        }
      }
    }
  }

  function kickWorker(): void {
    if (disposed || activeWorker) return;
    if (queue.length === 0) {
      resolveIdleIfNeeded();
      return;
    }
    if (isInstant()) {
      // Non dovrebbe succedere (in istantaneo non si accoda), per sicurezza.
      queue = [];
      resolveIdleIfNeeded();
      return;
    }
    activeWorker = true;
    const workerId = ++workerSeq;
    currentWorkerId = workerId;
    const gen = generation;
    void runWorker(workerId, gen);
  }

  /* ------------------------------- interfaccia ------------------------------ */

  function isIdle(): boolean {
    return disposed || (queue.length === 0 && !activeWorker);
  }

  function handleUpdate(payload: GameUpdatePayload): void {
    if (disposed || !payload) return;
    const game = payload.game;

    if (payload.reset) {
      // Reset: nessun callback (lo store ricostruisce registro/presentazione dallo snapshot).
      cancelAll();
      batchHasModal = false;
      if (game) {
        lastGame = game;
        lastSeq = game.seq;
        const stage = getStage();
        if (stage) pushStageOptions(stage, false, true);
        applyFinalState(game, { dismissCard: true, closeDeed: true });
      } else {
        deedOpen = false;
        deedSpace = null;
      }
      resolveIdleIfNeeded();
      return;
    }

    if (!game) return;
    lastGame = game;
    lastSeq = game.seq;

    emitBusy();

    const stage = getStage();
    if (stage) pushStageOptions(stage, false, true);

    const events = Array.isArray(payload.events)
      ? payload.events.filter(
          (event): event is GameEvent => !!event && typeof event === 'object',
        )
      : [];

    if (isInstant()) {
      cancelAll();
      batchHasModal = false;
      for (const event of events) {
        emitPresented(event);
        if (event.type === 'DiceRolled' || event.type === 'CardDiceRolled') {
          emitRollSettled(event);
        }
      }
      applyFinalState(game);
      const modal = modalForPhase(game.phase);
      if (modal) {
        emitModal(modal, game.seq);
      } else {
        emitIdle(game.seq);
        fireResetCamera();
      }
      resolveIdleIfNeeded();
      return;
    }

    batchHasModal = false;
    if (events.length > 0) {
      for (const event of events) queue.push({ event, game });
      kickWorker();
    } else if (!activeWorker && queue.length === 0) {
      finishAnimatedBatch();
    }
  }

  function setSpeed(speed: AnimationSpeed): void {
    opts.speed = normalizeSpeed(speed);
    if (disposed) return;
    const stage = getStage();
    if (stage) pushStageOptions(stage, true, false);
    if (isInstant()) flushForInstant();
  }

  function setReducedMotion(reduced: boolean): void {
    opts.reducedMotion = Boolean(reduced);
    if (disposed) return;
    const stage = getStage();
    if (stage) pushStageOptions(stage, true, false);
    if (isInstant()) flushForInstant();
  }

  function setMuted(muted: boolean): void {
    opts.muted = Boolean(muted);
    try {
      audio.setMuted(opts.muted);
    } catch (err) {
      warn('audio', err);
    }
  }

  function setCameraMode(mode: CameraMode): void {
    opts.cameraMode = normalizeCameraMode(mode);
    if (disposed) return;
    const stage = getStage();
    if (stage) pushStageOptions(stage, false, true);
  }

  function clear(): void {
    cancelAll();
    batchHasModal = false;
  }

  function dispose(): void {
    disposed = true;
    cancelAll();
    batchHasModal = false;
    resolveIdleIfNeeded();
  }

  function whenIdle(): Promise<void> {
    if (isIdle()) return Promise.resolve();
    return new Promise<void>((resolve) => {
      idleResolvers.push(resolve);
    });
  }

  return {
    handleUpdate,
    isIdle,
    whenIdle,
    setSpeed,
    setReducedMotion,
    setMuted,
    setCameraMode,
    clear,
    dispose,
  };
}
