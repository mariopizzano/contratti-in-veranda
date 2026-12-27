import { gsap } from 'gsap';
import * as THREE from 'three';
import type {
  AnimationSpeed,
  CameraMode,
  CameraPreset,
  DeckId,
  GameCard,
  GameView,
  MoneyParty,
  MoveReason,
  PlayerId,
  StageApi,
  Theme,
  TradeClickAction,
  TradeDraftView,
} from '@monopoly/protocol';
import type { ThemeArtBundle } from '../theme-art';
import {
  BANK_POS,
  BANK_TOP_Y,
  BOARD_TOP_Y,
  CAMERA_FOV,
  DICE_SPOTS,
  diceHandSlot,
  cameraLimitsFor,
  DYNAMIC_EMPHASIS_MS,
  FACE_NORMALS,
  JAIL_DICE_SPOTS,
  isSmallBoard,
  JAIL_SPACE,
  POT_POS,
  READING_CARD_HEIGHT,
  clampSpace,
  deckSpot,
  dynamicPoseFor,
  overviewPoseFor,
  readingSlotFor,
  boughtSlotFor,
  spaceCenter,
  tokenSpot,
  type BuildingKind,
  type CameraPose,
  type FocusPoint2,
  type ViewportSize,
  type WorldSpot,
} from './geometry';
import { QUALITY_SETTINGS, detectQuality, readQualityEnv, type QualityChoice } from './quality';
import { deckCardQuaternion } from './pose';
import { DIE_RADIUS, DIE_SIZE } from './dice-shape';
import { planThrow, topAxis } from './dice-sim';
import { MOTION_STYLE, headingYaw, isGlider, motionPose, pathYaw, restYaw, travelProgress, turnToward } from './token-motion';
import {
  banknoteCanvasFor,
  cardBackCanvasFor,
  cardFrontCanvasFor,
  deedCanvasFor,
  getArtForTheme,
  isUsableCanvas,
  mulberry32,
  safeCall,
  textureFromCanvas,
} from './materials';
import type {
  AnimEntry,
  BuildingHandle,
  CameraHandle,
  CardHandle,
  CardPhase,
  CelebrateLightHandle,
  DeedHandle,
  DeedBuyer,
  DeedState,
  DeckHandle,
  DiceHandle,
  EffectsHandle,
  JailHandle,
  MoneyNoteHandle,
  SceneMode,
  TokenHandle,
  TokenVisualState,
} from './types';

const UP = new THREE.Vector3(0, 1, 0);
const _v1 = new THREE.Vector3();
/** Durata minima dello scuotimento e dell'arco dalla mano al tabellone (s, a velocità normale). */
const SHAKE_MIN_S = 0.9;
/** Ritmo della mano che agita i dadi (rad/s): poco più di due scosse al secondo. */
const SHAKE_BEAT = 15;
/** Altezza sul tabellone a cui si agitano i dadi degli altri giocatori. */
const TABLE_SHAKE_Y = 1.5;
const TOSS_S = 0.42;
/** Strada massima dopo il primo rimbalzo: i dadi non toccano mai pedine ed edifici sulle caselle. */
const DICE_MAX_RUN = 2.5;

const _e1 = new THREE.Euler();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();
const _q4 = new THREE.Quaternion();
const _fwd = new THREE.Vector3();
const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _slotPos = new THREE.Vector3();
const _slotQuat = new THREE.Quaternion();

/** Reading slot distance / scale share the pure geometry helper constants. */
const READING_TAN_HALF = Math.tan((CAMERA_FOV * Math.PI) / 360);

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clampLevel5(n: number): number {
  return Math.max(0, Math.min(5, Math.trunc(Number.isFinite(n) ? n : 0)));
}

/** Punto e orientamento della "mano" quando i dadi si agitano sul tabellone. */
interface HandAnchor {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
}

interface MoneySlot {
  handle: MoneyNoteHandle;
  busy: boolean;
}

/**
 * Imperative brain of the 3D stage.
 * Owns all animated objects (tokens, buildings, dice, cards, money, effects) and implements StageApi.
 * React components only render meshes and register their handles here.
 */
export class StageController implements StageApi {
  theme: Theme;
  art: ThemeArtBundle | null = null;
  myId = '';

  /* ------------------------------ settings ------------------------------ */
  private animSpeed: AnimationSpeed = 1;
  cameraMode: CameraMode = 'overview';
  sceneMode: SceneMode = 'lobby';
  private qualityOverride: QualityChoice = 'auto';
  private resolvedQuality: 'low' | 'medium' | 'high' = 'medium';

  /* --------------------------- trade desk (A7d) --------------------------- */
  /** Trade selected in the UI bar (passive data consumed by DeskLayer). */
  selectedTradeId: string | null = null;
  /** Local trade draft being built (passive data consumed by DeskLayer). */
  tradeDraft: TradeDraftView | null = null;
  /** Click handler registered by the lead's Scene wrapper / store for 3D trade interactions. */
  tradeClickHandler: ((action: TradeClickAction) => void) | null = null;

  /** Notified when the user first grabs the camera outside 'free' (store switches to free). */
  private userCameraControlHandler: ((mode: 'free' | 'overview') => void) | null = null;

  /* ------------------------------ subscriptions ------------------------------ */
  private version = 0;
  private listeners = new Set<() => void>();
  private qualityListeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getVersion = (): number => this.version;
  subscribeQuality = (listener: () => void): (() => void) => {
    this.qualityListeners.add(listener);
    return () => {
      this.qualityListeners.delete(listener);
    };
  };
  getQualitySnapshot = (): 'low' | 'medium' | 'high' => this.resolvedQuality;

  private emit(): void {
    this.version++;
    for (const l of [...this.listeners]) l();
  }

  /* ------------------------------ React-visible state ------------------------------ */
  /** Present tokens (rendered by <Tokens/>). Mutated imperatively by the controller. */
  tokens: TokenVisualState[] = [];
  tokenState = new Map<PlayerId, TokenVisualState>();
  themeRev = 0;

  /* ------------------------------ registered handles ------------------------------ */
  camera: CameraHandle | null = null;
  private tokenHandles = new Map<PlayerId, TokenHandle>();
  private buildingSlots = new Map<number, { houses: Array<BuildingHandle | null>; hotel: BuildingHandle | null }>();
  private diceHandles: [DiceHandle, DiceHandle] | null = null;
  private deckHandles: Partial<Record<DeckId, DeckHandle>> = {};
  private cardHandle: CardHandle | null = null;
  private deedHandle: DeedHandle | null = null;
  private moneyHandles: MoneyNoteHandle[] = [];
  private effects: EffectsHandle | null = null;
  private celebrateLight: CelebrateLightHandle | null = null;
  private jail: JailHandle | null = null;

  /* ------------------------------ logical state ------------------------------ */
  private lastGameId: string | null = null;
  private active = false;
  private levels = new Map<number, number>();
  /** Last known canvas size in CSS pixels (reported by CameraRig); used for the HUD-aware overview fit. */
  private viewport: ViewportSize = { width: 1440, height: 900 };
  /** True while the camera is on the fitted full-board pose (standard or dynamic emphasis). */
  private atOverview = true;
  private overviewDist: { width: number; height: number; dist: number } | null = null;
  /** Focus target of the current 'dynamic' emphasis (null = standard overview angles). */
  private dynamicFocus: FocusPoint2 | null = null;
  /** Scene mode the last gameover/lobby camera move was computed for. */
  private cameraMoving = false;

  /* ------------------------------ animations ------------------------------ */
  private anims = new Set<AnimEntry>();
  private tokenAnims = new Map<PlayerId, AnimEntry>();
  private buildingAnims = new Map<number, AnimEntry>();
  private diceAnim: AnimEntry | null = null;
  /** Dadi in mano (vicino alla camera o sul tabellone): da quando si agitano e dove stavano prima. */
  private shaking: { entry: AnimEntry; start: number; rest: Array<{ p: THREE.Vector3; q: THREE.Quaternion }> } | null = null;
  private diceSound: ((kind: 'shake' | 'land') => void) | null = null;
  private cardAnim: AnimEntry | null = null;
  private deckAnim: AnimEntry | null = null;
  private deedAnimEntry: AnimEntry | null = null;

  /* ------------------------------ cards / deed state ------------------------------ */
  cardPhase: CardPhase = 'hidden';
  cardShownAt = 0;
  private currentCardDeck: DeckId = 'chance';
  private deedVisible = false;
  private deedPersistent = false;
  private deedSpace: number | null = null;
  /**
   * Deed slot state applied every frame by <DeedCard/> (vedi `DeedState`).
   */
  deedBuyer: DeedBuyer | null = null;
  readonly deedState: DeedState = { pop: 1, alpha: 1, rise: 0, side: 0, stamp: 0 };
  private cardTextures: THREE.Texture[] = [];
  private deedTextures = new Map<number, THREE.CanvasTexture>();
  private banknoteTextures = new Map<number, THREE.CanvasTexture>();
  private moneySlots: MoneySlot[] = [];

  /* ------------------------------ counters / rng ------------------------------ */
  private diceRollSeq = 0;
  private moneySeq = 1;

  constructor(theme: Theme, art?: ThemeArtBundle | null) {
    this.theme = theme;
    this.art = art ?? getArtForTheme(theme);
    this.resolvedQuality = detectQuality(readQualityEnv());
  }

  /* ===================================================================================== */
  /*                                    Wiring / lifecycle                                 */
  /* ===================================================================================== */

  setActive(active: boolean): void {
    this.active = active;
    if (!active) {
      this.killAllAnims();
      this.hideCardInstant();
      this.settleDeckTopInstant();
      this.hideDeedInstant();
      this.clearMoney();
      this.effects?.clear();
      this.resetCelebrateLight();
      this.resetTokenTransforms();
    }
  }

  isActive(): boolean {
    return this.active;
  }

  setMyId(id: string): void {
    this.myId = id;
  }

  getMyId(): string {
    return this.myId;
  }

  setTheme(theme: Theme, art?: ThemeArtBundle | null): void {
    if (this.theme === theme && (art === undefined || art === this.art)) return;
    this.killAllAnims();
    this.hideCardInstant();
    this.settleDeckTopInstant();
    this.hideDeedInstant();
    this.clearMoney();
    this.resetCelebrateLight();
    this.theme = theme;
    this.art = art ?? getArtForTheme(theme);
    this.disposeThemeCaches();
    this.themeRev++;
    this.levels.clear();
    this.applyAllBuildingsInstant();
    this.emit();
  }

  private disposeThemeCaches(): void {
    for (const t of this.deedTextures.values()) t.dispose();
    this.deedTextures.clear();
    for (const t of this.banknoteTextures.values()) t.dispose();
    this.banknoteTextures.clear();
    for (const slot of this.moneySlots) {
      slot.handle.mat.map = null;
      slot.handle.mat.needsUpdate = true;
    }
    this.disposeCardTextures();
  }

  private resetTokenTransforms(): void {
    for (const [id, handle] of this.tokenHandles) {
      const st = this.tokenState.get(id);
      if (st) this.placeTokenInstant(st, handle);
      else {
        handle.root.visible = true;
        handle.root.scale.set(1, 1, 1);
        handle.body.scale.set(1, 1, 1);
        handle.body.rotation.set(0, 0, 0);
        for (const m of handle.mats) {
          const mat = m as THREE.MeshStandardMaterial;
          mat.opacity = 1;
          mat.transparent = false;
          mat.depthWrite = true;
        }
      }
    }
  }

  /** Called by <Stage/> whenever the `game` prop changes (passive data only, except auto-sync). */
  onGameProp(game: GameView | null): void {
    if (!game) {
      if (this.lastGameId !== null) {
        this.lastGameId = null;
        this.clearTable();
      }
      return;
    }
    if (game.gameId !== this.lastGameId) {
      this.lastGameId = game.gameId;
      this.sync(game);
    }
    // Same gameId: normal state update. Passive data (owner frames, mortgage tags) is rendered
    // directly from the prop by <Board/>; tokens/buildings are NOT touched here.
  }

  /* ===================================================================================== */
  /*                              Handle registration (React)                              */
  /* ===================================================================================== */

  attachCamera(handle: CameraHandle): void {
    this.camera = handle;
    this.atOverview = true;
    handle.snapTo(this.modePose());
  }
  detachCamera(handle: CameraHandle): void {
    if (this.camera === handle) this.camera = null;
  }

  /**
   * Report the canvas size (CSS px). The fitted full-board pose is re-fitted to the HUD safe area:
   * while the camera sits on a fitted pose (overview, dynamic emphasis, or a user overview preset)
   * it snaps to the new fit so resizing/rotating the device never crops the board. Free user
   * cameras are left untouched. An open card/deed repositions itself every frame from this viewport.
   */
  setViewport(width: number, height: number): void {
    if (!(width > 0) || !(height > 0)) return;
    if (Math.abs(width - this.viewport.width) < 0.5 && Math.abs(height - this.viewport.height) < 0.5) return;
    this.viewport = { width, height };
    if (this.camera && this.atOverview) {
      this.camera.snapTo(this.modePose());
    }
  }

  attachToken(id: PlayerId, handle: TokenHandle): void {
    this.tokenHandles.set(id, handle);
    const st = this.tokenState.get(id);
    if (st) this.placeTokenInstant(st, handle);
  }
  detachToken(id: PlayerId, handle: TokenHandle): void {
    if (this.tokenHandles.get(id) === handle) this.tokenHandles.delete(id);
  }

  attachDice(handles: [DiceHandle, DiceHandle]): void {
    this.diceHandles = handles;
    for (let i = 0; i < 2; i++) {
      const h = handles[i];
      const spot = DICE_SPOTS[i]!;
      h.root.position.set(spot.x, spot.y, spot.z);
      StageController.faceQuat(3 + i, 0.6 + i * 0.9, _q4);
      h.die.quaternion.copy(_q4);
    }
  }
  detachDice(handles: [DiceHandle, DiceHandle]): void {
    if (this.diceHandles === handles) this.diceHandles = null;
  }

  attachBuildingSlot(space: number, kind: BuildingKind, index: number, handle: BuildingHandle): void {
    let entry = this.buildingSlots.get(space);
    if (!entry) {
      entry = { houses: [null, null, null, null], hotel: null };
      this.buildingSlots.set(space, entry);
    }
    if (kind === 'house') entry.houses[index] = handle;
    else entry.hotel = handle;
    const level = this.levels.get(space) ?? 0;
    const active = (kind === 'house' && level < 5 && index < level) || (kind === 'hotel' && level >= 5);
    this.resetSlot(handle, active);
  }
  detachBuildingSlot(space: number, kind: BuildingKind, index: number, handle: BuildingHandle): void {
    const entry = this.buildingSlots.get(space);
    if (!entry) return;
    if (kind === 'house') {
      if (entry.houses[index] === handle) entry.houses[index] = null;
    } else if (entry.hotel === handle) {
      entry.hotel = null;
    }
  }

  attachDeck(deck: DeckId, handle: DeckHandle): void {
    this.deckHandles[deck] = handle;
    handle.top.position.set(0, handle.restY, 0);
  }
  detachDeck(deck: DeckId, handle: DeckHandle): void {
    if (this.deckHandles[deck] === handle) delete this.deckHandles[deck];
  }

  attachCard(handle: CardHandle): void {
    this.cardHandle = handle;
    handle.group.visible = this.cardPhase !== 'hidden';
  }
  detachCard(handle: CardHandle): void {
    if (this.cardHandle === handle) {
      this.cardHandle = null;
      if (this.cardPhase !== 'hidden') this.cardPhase = 'hidden';
    }
  }

  attachDeed(handle: DeedHandle): void {
    this.deedHandle = handle;
    handle.group.visible = false;
  }
  detachDeed(handle: DeedHandle): void {
    if (this.deedHandle === handle) {
      this.deedHandle = null;
      this.deedVisible = false;
    }
  }

  attachMoney(handles: MoneyNoteHandle[]): void {
    this.moneyHandles = handles;
    this.moneySlots = handles.map((handle) => ({ handle, busy: false }));
  }
  detachMoney(handles: MoneyNoteHandle[]): void {
    if (this.moneyHandles === handles) {
      this.moneyHandles = [];
      this.moneySlots = [];
    }
  }

  attachEffects(handle: EffectsHandle): void {
    this.effects = handle;
  }
  detachEffects(handle: EffectsHandle): void {
    if (this.effects === handle) this.effects = null;
  }

  attachCelebrateLight(handle: CelebrateLightHandle): void {
    this.celebrateLight = handle;
    handle.light.intensity = 0;
  }
  detachCelebrateLight(handle: CelebrateLightHandle): void {
    if (this.celebrateLight === handle) this.celebrateLight = null;
  }

  attachJail(handle: JailHandle): void {
    this.jail = handle;
    handle.setActive(this.tokens.some((t) => t.inJail));
  }
  detachJail(handle: JailHandle): void {
    if (this.jail === handle) this.jail = null;
  }

  /* ===================================================================================== */
  /*                                    Settings (StageApi)                               */
  /* ===================================================================================== */

  setQuality(quality: QualityChoice): void {
    this.qualityOverride = quality;
    const next = quality === 'auto' ? detectQuality(readQualityEnv()) : quality;
    if (next !== this.resolvedQuality) {
      this.resolvedQuality = next;
      for (const l of [...this.qualityListeners]) l();
    }
  }

  /**
   * Switch player-local camera mode:
   *  - 'free' cancels any camera tween in place (no jump) and hands the camera to OrbitControls;
   *  - 'overview' / 'dynamic' cancel any tween and smoothly re-fit the whole board.
   */
  setCameraMode(mode: CameraMode): void {
    const prev = this.cameraMode;
    if (prev === mode) return;
    this.cameraMode = mode;
    this.cancelCameraMove();
    if (mode === 'free') {
      // Keep the exact current view: the drag that triggered this keeps going without a jump.
      return;
    }
    this.dynamicFocus = null;
    this.atOverview = true;
    if (this.camera) {
      void this.moveCamera(this.modePose(), 600, { overview: true });
    }
  }

  /** Register (or clear) the callback invoked on the first user camera interaction. */
  setUserCameraControlHandler(handler: ((mode: 'free' | 'overview') => void) | null): void {
    this.userCameraControlHandler = handler;
  }

  /**
   * Called by CameraRig on OrbitControls 'start' (drag/pinch/wheel). If the camera is still managed
   * ('overview' or 'dynamic'), switch to 'free' in place, keep the drag alive and notify the store
   * through the callback so the persisted mode becomes 'free'. No-op when already free.
   */
  handleUserCameraControlStart(): void {
    if (this.cameraMode === 'free') return;
    this.cancelCameraMove();
    this.cameraMode = 'free';
    this.atOverview = false;
    this.dynamicFocus = null;
    const handler = this.userCameraControlHandler;
    if (handler) handler('free');
  }

  setAnimationSpeed(speed: AnimationSpeed): void {
    this.animSpeed = speed === 0 || speed === 2 ? speed : 1;
  }

  setSceneMode(mode: SceneMode): void {
    const prev = this.sceneMode;
    this.sceneMode = mode;
    // 'free' is owned by the player: the stage never moves the camera in free mode.
    const free = this.cameraMode === 'free';
    if (mode === 'lobby') {
      this.clearTable();
      if (free) return;
      this.dynamicFocus = null;
      void this.moveCamera(this.modePose(), prev === 'lobby' ? 0 : 900, { overview: true });
    } else if (mode === 'playing') {
      this.resetCelebrateLight();
      if (free) return;
      if (prev !== 'playing') {
        this.dynamicFocus = null;
        void this.moveCamera(this.modePose(), 700, { overview: true });
      }
    } else {
      if (free) return;
      this.dynamicFocus = null;
      void this.moveCamera(this.modePose(), 1000, { overview: true });
    }
  }

  /* ===================================================================================== */
  /*                                   Trade desk (StageApi)                               */
  /* ===================================================================================== */

  setSelectedTrade(id: string | null): void {
    this.selectedTradeId = id;
    this.emit();
  }

  setTradeDraft(draft: TradeDraftView | null): void {
    this.tradeDraft = draft ? { ...draft, givePropertyIds: [...draft.givePropertyIds], receivePropertyIds: [...draft.receivePropertyIds] } : null;
    this.emit();
  }

  setTradeClickHandler(handler: ((action: TradeClickAction) => void) | null): void {
    this.tradeClickHandler = handler;
  }

  private speedFactor(): number {
    return this.animSpeed === 0 ? 0 : this.animSpeed === 2 ? 0.5 : 1;
  }

  private particleFactor(): number {
    return QUALITY_SETTINGS[this.resolvedQuality].particles;
  }

  private dustCount(base: number): number {
    return Math.max(2, Math.round(base * this.particleFactor()));
  }

  getResolvedQuality(): 'low' | 'medium' | 'high' {
    return this.resolvedQuality;
  }

  /* ===================================================================================== */
  /*                                     Timeline helpers                                  */
  /* ===================================================================================== */

  private startTimeline(build: (tl: gsap.core.Timeline) => void, onKill?: () => void): { promise: Promise<void>; entry: AnimEntry } {
    let resolveFn: () => void = () => undefined;
    const promise = new Promise<void>((resolve) => {
      resolveFn = resolve;
    });
    let finished = false;
    let tl: gsap.core.Timeline | null = null;
    const finish = (): void => {
      if (finished) return;
      finished = true;
      this.anims.delete(entry);
      resolveFn();
    };
    const entry: AnimEntry = {
      kill: () => {
        if (finished) return;
        try {
          tl?.kill();
        } catch {
          /* ignore */
        }
        try {
          onKill?.();
        } catch {
          /* ignore */
        }
        finish();
      },
    };
    tl = gsap.timeline({ onComplete: finish });
    this.anims.add(entry);
    build(tl);
    if (!(tl.duration() > 0)) {
      try {
        tl.kill();
      } catch {
        /* ignore */
      }
      finish();
    }
    return { promise, entry };
  }

  private cancelEntry(entry: AnimEntry | null | undefined): void {
    if (entry) entry.kill();
  }

  private killAllAnims(): void {
    for (const entry of [...this.anims]) entry.kill();
    this.anims.clear();
    this.tokenAnims.clear();
    this.buildingAnims.clear();
    this.diceAnim = null;
    this.shaking = null;
    this.cardAnim = null;
    this.deckAnim = null;
    this.deedAnimEntry = null;
    this.cameraMoving = false;
  }

  /* ===================================================================================== */
  /*                                   Camera (StageApi)                                   */
  /* ===================================================================================== */

  /** Standard fitted overview pose for the current viewport (HUD-aware full-board fit). */
  private standardPose(): CameraPose {
    return overviewPoseFor(this.viewport);
  }

  /**
   * Pose for the current mode / scene:
   *  - dynamic: moves in towards the current focus target, full-board fit without one;
   *  - overview: standard full-board fit (lobby); gameover uses a slightly lower celebratory angle
   *    that is still fitted to the whole board;
   *  - free: not used (the stage never moves the free camera).
   */
  private modePose(): CameraPose {
    if (this.cameraMode === 'dynamic') return dynamicPoseFor(this.viewport, this.dynamicFocus);
    if (this.sceneMode === 'gameover') return overviewPoseFor(this.viewport, { az: 0.32, el: 0.78 });
    return this.standardPose();
  }

  /** Current fitted pose (used by CameraRig for orbit limits). */
  getModePose(): CameraPose {
    return this.modePose();
  }

  /** Distanza della panoramica per questo schermo: riferimento per i limiti di zoom e scorrimento. */
  getOverviewDistance(): number {
    const { width, height } = this.viewport;
    if (this.overviewDist?.width !== width || this.overviewDist.height !== height) {
      this.overviewDist = { width, height, dist: this.standardPose().dist };
    }
    return this.overviewDist.dist;
  }

  /** Tasti + e − : zoom graduale; come ogni gesto manuale passa alla camera libera. */
  zoomCamera(factor: number): void {
    if (!this.camera || !(factor > 0)) return;
    this.handleUserCameraControlStart();
    void this.camera.zoomTo(this.camera.getDistance() * factor, null, this.speedFactor() === 0 ? 0 : 260);
  }

  /** Doppio tocco: avvicina al punto toccato; se si è già vicini torna alla panoramica. */
  toggleZoomAt(point: FocusPoint2): void {
    const cam = this.camera;
    if (!cam) return;
    const overview = this.getOverviewDistance();
    const ms = this.speedFactor() === 0 ? 0 : 420;
    if (this.cameraMode === 'free' && cam.getDistance() < overview * 0.72) {
      this.setCameraMode('overview');
      this.userCameraControlHandler?.('overview');
      return;
    }
    this.handleUserCameraControlStart();
    const near = Math.max(cameraLimitsFor(overview).minDist, overview * (isSmallBoard(this.viewport) ? 0.36 : 0.45));
    void cam.zoomTo(near, point, ms);
  }

  /** Cancel a running camera tween (CameraRig resolves its promise and keeps the current view). */
  private cancelCameraMove(): void {
    this.cameraMoving = false;
    this.camera?.cancelMove();
  }

  private moveCamera(pose: CameraPose, durationMs: number, opts?: { overview?: boolean }): Promise<void> {
    this.atOverview = !!opts?.overview;
    const cam = this.camera;
    if (!cam) return Promise.resolve();
    const factor = this.speedFactor();
    const ms = factor === 0 ? 0 : durationMs * factor;
    if (ms <= 0) {
      this.cameraMoving = false;
      cam.snapTo(pose);
      return Promise.resolve();
    }
    this.cameraMoving = true;
    return cam.moveTo(pose, ms).finally(() => {
      this.cameraMoving = false;
    });
  }

  /**
   * 'overview' and 'free': focus helpers are resolved no-ops (the camera never leaves the fitted
   * board / the user view). 'dynamic': the camera moves in towards the target (see dynamicPoseFor).
   */
  private dynamicEmphasis(point: FocusPoint2 | null, durationMs: number): Promise<void> {
    if (this.cameraMode !== 'dynamic') return Promise.resolve();
    this.dynamicFocus = point;
    return this.moveCamera(dynamicPoseFor(this.viewport, point), durationMs, { overview: true });
  }

  focusSpace(spaceIndex: number, durationMs?: number): Promise<void> {
    if (this.cameraMode !== 'dynamic') return Promise.resolve();
    const c = spaceCenter(clampSpace(spaceIndex));
    return this.dynamicEmphasis({ x: c.x, z: c.z }, durationMs ?? DYNAMIC_EMPHASIS_MS);
  }

  focusPlayer(playerId: string, durationMs?: number): Promise<void> {
    if (this.cameraMode !== 'dynamic') return Promise.resolve();
    const st = this.tokenState.get(playerId);
    if (!st) return Promise.resolve();
    const handle = this.tokenHandles.get(playerId);
    if (handle) {
      const p = handle.root.position;
      return this.dynamicEmphasis({ x: p.x, z: p.z }, durationMs ?? DYNAMIC_EMPHASIS_MS);
    }
    const spot = tokenSpot(st.space, st.seat, st.inJail);
    return this.dynamicEmphasis({ x: spot.x, z: spot.z }, durationMs ?? DYNAMIC_EMPHASIS_MS);
  }

  focusDice(durationMs?: number): Promise<void> {
    if (this.cameraMode !== 'dynamic') return Promise.resolve();
    let x = (DICE_SPOTS[0].x + DICE_SPOTS[1].x) / 2;
    let z = (DICE_SPOTS[0].z + DICE_SPOTS[1].z) / 2;
    if (this.diceHandles) {
      const a = this.diceHandles[0].root.position;
      const b = this.diceHandles[1].root.position;
      x = (a.x + b.x) / 2;
      z = (a.z + b.z) / 2;
    }
    return this.dynamicEmphasis({ x, z }, durationMs ?? DYNAMIC_EMPHASIS_MS);
  }

  focusDeck(deck: DeckId, durationMs?: number): Promise<void> {
    if (this.cameraMode !== 'dynamic') return Promise.resolve();
    const p = deckSpot(deck);
    return this.dynamicEmphasis({ x: p.x, z: p.z }, durationMs ?? DYNAMIC_EMPHASIS_MS);
  }

  focusCenter(durationMs?: number): Promise<void> {
    if (this.cameraMode !== 'dynamic') return Promise.resolve();
    return this.dynamicEmphasis(null, durationMs ?? DYNAMIC_EMPHASIS_MS);
  }

  /** 'dynamic': back to the standard full-board fit. 'overview' / 'free': resolved no-op. */
  resetCamera(durationMs?: number): Promise<void> {
    if (this.cameraMode !== 'dynamic') return Promise.resolve();
    this.dynamicFocus = null;
    return this.moveCamera(this.standardPose(), durationMs ?? 700, { overview: true });
  }

  /**
   * Explicit user camera preset. Works in every mode (including free, where the camera stays free)
   * and bypasses the focus no-ops of overview/free because it is a direct player request.
   */
  async userCameraPreset(preset: CameraPreset): Promise<void> {
    const cam = this.camera;
    if (!cam) return;
    this.cancelCameraMove();
    const ms = DYNAMIC_EMPHASIS_MS;
    if (preset === 'overview') {
      this.dynamicFocus = null;
      await this.moveCamera(this.standardPose(), ms, { overview: true });
      return;
    }
    // 'myToken': frame the player's own token (falls back to the overview when not seated yet).
    const own = (this.myId ? this.tokenState.get(this.myId) : undefined) ?? null;
    if (!own) {
      this.dynamicFocus = null;
      await this.moveCamera(this.standardPose(), ms, { overview: true });
      return;
    }
    const handle = this.tokenHandles.get(own.id);
    let x: number;
    let y: number;
    let z: number;
    if (handle) {
      x = handle.root.position.x;
      y = handle.root.position.y + 0.12;
      z = handle.root.position.z;
    } else {
      const spot = tokenSpot(own.space, own.seat, own.inJail);
      x = spot.x;
      y = spot.y + 0.12;
      z = spot.z;
    }
    const pose: CameraPose = {
      target: [x, y, z],
      az: 0,
      el: 0.98,
      dist: 7.4,
      maxDist: 9.6,
    };
    await this.moveCamera(pose, ms, { overview: false });
  }

  /** Kept for compatibility: there is no automatic camera drift anymore. */
  canDrift(): boolean {
    return false;
  }

  isOverlayShown(): boolean {
    return this.cardPhase !== 'hidden' || this.deedVisible;
  }

  /** True while the deed/contract occupies the reading slot (persistent openDeed or showDeed). */
  isDeedShown(): boolean {
    return this.deedVisible;
  }

  getCameraView() {
    return this.camera ? this.camera.getView() : null;
  }

  isCardShown(): boolean {
    return this.cardPhase === 'shown';
  }

  /* ===================================================================================== */
  /*                         Reading slot (card / deed in front of camera)                  */
  /* ===================================================================================== */

  /**
   * Compute the world pose of the reading slot in front of the CURRENT camera view (so it also
   * works in free mode). Returns the uniform scale for a 2:3 plane of height READING_CARD_HEIGHT
   * (1.8 world units). The slot sits in the HUD safe area (see readingSlotFor) and always faces
   * the camera (no glare, flat readable plane).
   */
  private readingSlotTransform(outPos: THREE.Vector3, outQuat: THREE.Quaternion, side = 0): number {
    const cam = this.camera;
    if (!cam) return 0;
    const view = cam.getView();
    const slot = readingSlotFor(this.viewport);
    let { ndcX, ndcY, heightFrac } = slot;
    if (side > 0) {
      const to = boughtSlotFor(this.viewport);
      ndcX = lerp(ndcX, to.ndcX, side);
      ndcY = lerp(ndcY, to.ndcY, Math.min(1, side));
      heightFrac = lerp(heightFrac, to.heightFrac, Math.min(1, side));
    }
    const d = slot.distance;
    const aspect = this.viewport.width / Math.max(1, this.viewport.height);
    _fwd.set(0, 0, -1).applyQuaternion(view.quaternion);
    _up.set(0, 1, 0).applyQuaternion(view.quaternion);
    _right.set(1, 0, 0).applyQuaternion(view.quaternion);
    outPos
      .copy(view.position)
      .addScaledVector(_fwd, d)
      .addScaledVector(_right, ndcX * d * READING_TAN_HALF * aspect)
      .addScaledVector(_up, ndcY * d * READING_TAN_HALF);
    outQuat.copy(view.quaternion);
    const worldH = 2 * d * READING_TAN_HALF * heightFrac;
    return worldH / READING_CARD_HEIGHT;
  }

  /**
   * Apply the current reading slot transform to a card/deed group. Called every frame by
   * <CardPresenter/> and <DeedCard/> while shown, so resizes, free-camera orbits and viewport
   * changes reposition/resize the reading card immediately.
   */
  applyReadingSlot(group: THREE.Object3D, extra?: Partial<DeedState>): boolean {
    if (!this.camera) return false;
    const scale = this.readingSlotTransform(_slotPos, _slotQuat, extra?.side ?? 0);
    if (!(scale > 0)) return false;
    const rise = extra?.rise ?? 0;
    if (rise !== 0) {
      _up.set(0, 1, 0).applyQuaternion(_slotQuat);
      _slotPos.addScaledVector(_up, rise);
    }
    group.position.copy(_slotPos);
    group.quaternion.copy(_slotQuat);
    group.scale.setScalar(scale * (extra?.pop ?? 1));
    return true;
  }

  /* ===================================================================================== */
  /*                                 Sync / table reset                                    */
  /* ===================================================================================== */

  sync(game: GameView): void {
    this.lastGameId = game.gameId;
    this.killAllAnims();
    this.hideCardInstant();
    this.settleDeckTopInstant();
    this.hideDeedInstant();
    this.clearMoney();
    this.effects?.clear();
    this.resetCelebrateLight();
    this.cardPhase = 'hidden';

    // Tokens roster
    const next: TokenVisualState[] = [];
    const players = Array.isArray(game.players) ? game.players : [];
    for (const p of players) {
      if (p.bankrupt) continue;
      const inJail = !!p.inJail;
      const space = inJail ? JAIL_SPACE : clampSpace(p.position);
      const seat = Number.isFinite(p.seat) ? p.seat : 0;
      next.push({
        id: p.id,
        tokenId: p.tokenId,
        color: p.color,
        name: p.name,
        seat,
        space,
        inJail,
      });
    }
    this.tokens = next;
    this.tokenState = new Map(next.map((t) => [t.id, t]));
    for (const st of next) {
      const h = this.tokenHandles.get(st.id);
      if (h) this.placeTokenInstant(st, h);
    }
    this.emit();

    // Buildings
    const levels = new Map<number, number>();
    const props = game.properties ?? {};
    for (const key of Object.keys(props)) {
      const idx = Number(key);
      if (!Number.isFinite(idx)) continue;
      const prop = props[idx as unknown as keyof typeof props];
      if (!prop) continue;
      const lvl = clampLevel5(prop.houses);
      if (lvl > 0 && this.isStreet(idx)) levels.set(idx, lvl);
    }
    this.levels = levels;
    this.applyAllBuildingsInstant();
    this.updateJailBars();

    // Dice resting faces
    const faces: [number, number] = game.lastRoll?.dice ?? [3, 4];
    this.placeDiceInstant(faces);
  }

  /** Clears everything on the board (lobby / new game without state). */
  clearTable(): void {
    this.killAllAnims();
    this.hideCardInstant();
    this.settleDeckTopInstant();
    this.hideDeedInstant();
    this.clearMoney();
    this.effects?.clear();
    this.resetCelebrateLight();
    this.tokens = [];
    this.tokenState.clear();
    this.emit();
    this.levels.clear();
    this.applyAllBuildingsInstant();
    this.updateJailBars();
    this.placeDiceInstant([3, 4]);
  }

  private isStreet(spaceIndex: number): boolean {
    const space = this.theme.spaces?.[spaceIndex];
    if (space) return space.type === 'street' && !!space.deed;
    // Theme data not loaded yet: fall back to layout (non-corner tiles).
    return spaceIndex > 0 && spaceIndex < 40 && spaceIndex % 10 !== 0;
  }

  private updateJailBars(): void {
    this.jail?.setActive(this.tokens.some((t) => t.inJail));
  }

  /* ===================================================================================== */
  /*                                         Tokens                                        */
  /* ===================================================================================== */

  isTokenMoving(playerId: PlayerId): boolean {
    return this.tokenAnims.has(playerId);
  }

  private placeTokenInstant(state: TokenVisualState, handle: TokenHandle): void {
    const spot = tokenSpot(state.space, state.seat, state.inJail);
    handle.root.visible = true;
    handle.root.position.set(spot.x, spot.y, spot.z);
    handle.root.scale.set(1, 1, 1);
    handle.body.position.set(0, 0, 0);
    handle.body.rotation.set(0, 0, 0);
    handle.body.scale.set(1, 1, 1);
    handle.model?.rotation.set(0, restYaw(state.space), 0);
    handle.halo.visible = state.inJail;
    for (const m of handle.mats) {
      const mat = m as THREE.MeshStandardMaterial;
      mat.opacity = 1;
      mat.transparent = false;
      mat.depthWrite = true;
    }
  }

  async moveToken(playerId: PlayerId, path: number[], opts?: { salary?: number; reason?: MoveReason }): Promise<void> {
    void opts;
    if (!this.active) return;
    const state = this.tokenState.get(playerId);
    const handle = this.tokenHandles.get(playerId);
    if (!state || !handle) return;

    this.cancelEntry(this.tokenAnims.get(playerId));
    this.tokenAnims.delete(playerId);

    const steps = Array.isArray(path) ? path.map((s) => clampSpace(s)) : [];
    const target = steps.length > 0 ? steps[steps.length - 1]! : state.space;
    const factor = this.speedFactor();

    if (factor === 0) {
      state.space = target;
      state.inJail = false;
      this.placeTokenInstant(state, handle);
      this.updateJailBars();
      return;
    }
    if (steps.length === 0) {
      state.inJail = false;
      this.placeTokenInstant(state, handle);
      this.updateJailBars();
      return;
    }

    const s = factor;
    const style = MOTION_STYLE[state.tokenId] ?? 'trot';
    const glide = isGlider(style);
    const model = handle.model;
    handle.root.scale.set(1, 1, 1);
    handle.body.rotation.set(0, 0, 0);
    handle.body.scale.set(1, 1, 1);
    handle.halo.visible = false;

    const stepSec = (Math.max(95, Math.min(260, 2600 / steps.length)) / 1000) * s;
    const total = stepSec * steps.length;
    const points = [
      { x: handle.root.position.x, y: handle.root.position.y, z: handle.root.position.z },
      ...steps.map((space) => tokenSpot(space, state.seat, false)),
    ];
    // Indietreggiando il muso resta verso il senso di marcia: l'auto va in retromarcia.
    const backwards = steps[0] === (state.space + 39) % 40;
    const headings = steps.map((_, i) => {
      const sign = backwards ? -1 : 1;
      return headingYaw((points[i + 1]!.x - points[i]!.x) * sign, (points[i + 1]!.z - points[i]!.z) * sign);
    });
    const startYaw = model?.rotation.y ?? 0;
    const finalYaw = restYaw(target);
    let landed = 0;
    let superseded = false;

    // In 'dynamic' la camera accompagna la pedina verso l'arrivo.
    if (this.cameraMode === 'dynamic') {
      const end = points[points.length - 1]!;
      void this.dynamicEmphasis({ x: end.x, z: end.z }, Math.max(700, (total * 1000) / s));
    }

    const { promise, entry } = this.startTimeline(
      (tl) => {
        const run = { t: 0 };
        tl.to(
          run,
          {
            t: 1,
            duration: total,
            ease: 'none',
            onUpdate: () => {
              const travelled = travelProgress(style, run.t) * steps.length;
              const k = Math.min(steps.length - 1, Math.floor(travelled));
              const u = Math.min(1, travelled - k);
              const speed = glide ? 4 * run.t * (1 - run.t) : 1;
              const pose = motionPose(style, u, k, speed);
              const a = points[k]!;
              const b = points[k + 1]!;
              handle.root.position.set(a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u + pose.y, a.z + (b.z - a.z) * u);
              const wide = 1 / Math.sqrt(pose.stretch);
              handle.body.scale.set(wide, pose.stretch, wide);
              if (model) {
                const turnIn = Math.min(1, travelled / 0.6);
                model.rotation.set(pose.roll, turnToward(startYaw, pathYaw(headings, k, u), turnIn) + pose.yaw, pose.pitch);
              }
              // sbuffi: a ogni atterraggio per chi salta, scia continua per chi scivola
              const passed = run.t >= 1 ? steps.length : k;
              if (passed > landed) {
                landed = passed;
                const puff = style === 'stomp' ? 5 : style === 'slide' ? 4 : style === 'sail' ? 0 : 2;
                if (puff > 0) this.effects?.dust([a.x, a.y + 0.03, a.z], this.dustCount(puff));
              }
            },
          },
          0,
        );
        // arrivo: assestamento elastico e giro verso la posizione di riposo
        tl.to(handle.body.scale, { x: 1.12, y: 0.82, z: 1.12, duration: 0.07 * s, ease: 'power2.out' }, total);
        tl.to(handle.body.scale, { x: 1, y: 1, z: 1, duration: 0.3 * s, ease: 'elastic.out(1, 0.45)' }, total + 0.07 * s);
        if (model) {
          const lastYaw = headings[headings.length - 1] ?? finalYaw;
          const settle = { t: 0 };
          tl.to(
            settle,
            {
              t: 1,
              duration: 0.32 * s,
              ease: 'power2.out',
              onUpdate: () => model.rotation.set(0, turnToward(lastYaw, finalYaw, settle.t), 0),
            },
            total + 0.02 * s,
          );
        }
      },
      () => {
        superseded = true;
      },
    );
    this.tokenAnims.set(playerId, entry);
    await promise;
    if (this.tokenAnims.get(playerId) === entry) this.tokenAnims.delete(playerId);
    if (superseded) return;
    if (this.tokenState.get(playerId) !== state) return;

    const finalSpot = tokenSpot(target, state.seat, false);
    state.space = target;
    state.inJail = false;
    handle.root.position.set(finalSpot.x, finalSpot.y, finalSpot.z);
    handle.body.rotation.set(0, 0, 0);
    handle.body.scale.set(1, 1, 1);
    handle.model?.rotation.set(0, restYaw(target), 0);
    handle.halo.visible = false;
    this.updateJailBars();
  }

  async teleportToken(playerId: PlayerId, to: number, opts?: { reason?: MoveReason }): Promise<void> {
    void opts;
    if (!this.active) return;
    const state = this.tokenState.get(playerId);
    const handle = this.tokenHandles.get(playerId);
    if (!state || !handle) return;
    const target = clampSpace(to);
    const inJail = target === JAIL_SPACE;

    this.cancelEntry(this.tokenAnims.get(playerId));
    this.tokenAnims.delete(playerId);

    const factor = this.speedFactor();
    if (factor === 0) {
      state.space = target;
      state.inJail = inJail;
      this.placeTokenInstant(state, handle);
      this.updateJailBars();
      return;
    }

    const s = factor;
    handle.root.scale.set(1, 1, 1);
    handle.body.rotation.set(0, 0, 0);
    handle.body.scale.set(1, 1, 1);
    handle.halo.visible = false;

    const end = tokenSpot(target, state.seat, inJail);
    const start = { x: handle.root.position.x, y: handle.root.position.y, z: handle.root.position.z };
    const mid = {
      x: (start.x + end.x) / 2,
      y: Math.max(start.y, end.y) + 2.4,
      z: (start.z + end.z) / 2,
    };
    const dur = 0.9 * s;
    const u = { t: 0 };
    const yawFrom = handle.model?.rotation.y ?? 0;
    let superseded = false;

    const { promise, entry } = this.startTimeline(
      (tl) => {
        tl.to(
          u,
          {
            t: 1,
            duration: dur,
            ease: 'power1.inOut',
            onUpdate: () => {
              const t = u.t;
              const k = 1 - t;
              const sn = Math.sin(Math.PI * t);
              handle.root.position.set(
                k * k * start.x + 2 * k * t * mid.x + t * t * end.x,
                k * k * start.y + 2 * k * t * mid.y + t * t * end.y,
                k * k * start.z + 2 * k * t * mid.z + t * t * end.z,
              );
              handle.body.rotation.y = t * Math.PI * 2;
              handle.model?.rotation.set(0, turnToward(yawFrom, restYaw(target), t), 0);
              handle.body.rotation.z = sn * 0.24;
              const sc = 1 + sn * 0.12;
              handle.body.scale.set(1 / Math.sqrt(sc), sc, 1 / Math.sqrt(sc));
            },
          },
          0,
        );
        tl.call(
          () => {
            this.effects?.dust([end.x, end.y + 0.04, end.z], this.dustCount(inJail ? 10 : 6));
          },
          undefined,
          dur,
        );
        tl.to(handle.body.scale, { x: 1.14, y: 0.8, z: 1.14, duration: 0.08 * s, ease: 'power2.out' }, dur);
        tl.to(handle.body.scale, { x: 1, y: 1, z: 1, duration: 0.28 * s, ease: 'elastic.out(1, 0.45)' }, dur + 0.08 * s);
      },
      () => {
        superseded = true;
      },
    );
    this.tokenAnims.set(playerId, entry);
    await promise;
    if (this.tokenAnims.get(playerId) === entry) this.tokenAnims.delete(playerId);
    if (superseded) return;
    if (this.tokenState.get(playerId) !== state) return;

    state.space = target;
    state.inJail = inJail;
    handle.root.position.set(end.x, end.y, end.z);
    handle.body.rotation.set(0, 0, 0);
    handle.body.scale.set(1, 1, 1);
    handle.model?.rotation.set(0, restYaw(target), 0);
    handle.halo.visible = inJail;
    this.updateJailBars();
  }

  /** Dispetti tra giocatori: muove solo il corpo della pedina, mai la casella. */
  nudgeToken(playerId: PlayerId, kind: 'hop' | 'bump'): void {
    const handle = this.tokenHandles.get(playerId);
    const s = this.speedFactor();
    if (!this.active || !handle || s === 0 || this.isTokenMoving(playerId)) return;
    const { body } = handle;
    const y = body.position.y;
    const tilt = body.rotation.z;
    const rest = (): void => {
      body.position.y = y;
      body.rotation.z = tilt;
    };
    const { promise, entry } = this.startTimeline((tl) => {
      if (kind === 'hop') {
        tl.to(body.position, { y: y + 0.55, duration: 0.2 * s, ease: 'power2.out' });
        tl.to(body.position, { y, duration: 0.4 * s, ease: 'bounce.out' });
      } else {
        // Cade su un fianco, resta un attimo a terra e si rialza dondolando.
        tl.to(body.rotation, { z: tilt + 1.45, duration: 0.42 * s, ease: 'bounce.out' }, 0);
        tl.to(body.position, { y: y + 0.12, duration: 0.2 * s }, 0);
        tl.to(body.rotation, { z: tilt, duration: 0.6 * s, ease: 'back.out(2.2)' }, 0.85 * s);
        tl.to(body.position, { y, duration: 0.3 * s }, 0.95 * s);
      }
    }, rest);
    this.tokenAnims.set(playerId, entry);
    void promise.then(() => {
      if (this.tokenAnims.get(playerId) !== entry) return;
      this.tokenAnims.delete(playerId);
      rest();
    });
  }

  async vanishToken(playerId: PlayerId): Promise<void> {
    if (!this.active) return;
    const state = this.tokenState.get(playerId);
    if (!state) return;
    this.cancelEntry(this.tokenAnims.get(playerId));
    this.tokenAnims.delete(playerId);
    const handle = this.tokenHandles.get(playerId);

    const removeFromRoster = (): void => {
      this.tokens = this.tokens.filter((t) => t.id !== playerId);
      if (this.tokenState.get(playerId) === state) this.tokenState.delete(playerId);
      this.emit();
      this.updateJailBars();
    };

    const factor = this.speedFactor();
    if (!handle || factor === 0) {
      if (handle) {
        handle.halo.visible = false;
        handle.root.visible = false;
      }
      removeFromRoster();
      return;
    }

    const s = factor;
    handle.halo.visible = false;
    for (const m of handle.mats) {
      const mat = m as THREE.MeshStandardMaterial;
      mat.transparent = true;
      mat.depthWrite = false;
    }
    const startY = handle.root.position.y;
    const p = { u: 0 };
    let superseded = false;

    const { promise, entry } = this.startTimeline(
      (tl) => {
        tl.to(
          p,
          {
            u: 1,
            duration: 0.72 * s,
            ease: 'power2.in',
            onUpdate: () => {
              const u = p.u;
              handle.root.position.y = startY + u * 0.9;
              handle.root.scale.setScalar(Math.max(0.02, 1 - u * 0.97));
              handle.body.rotation.y = u * 6.5;
              for (const m of handle.mats) (m as THREE.MeshStandardMaterial).opacity = 1 - u;
            },
          },
          0,
        );
        tl.call(
          () => {
            this.effects?.dust(
              [handle.root.position.x, BOARD_TOP_Y + 0.04, handle.root.position.z],
              this.dustCount(6),
            );
          },
          undefined,
          0.3 * s,
        );
      },
      () => {
        superseded = true;
      },
    );
    this.tokenAnims.set(playerId, entry);
    await promise;
    if (this.tokenAnims.get(playerId) === entry) this.tokenAnims.delete(playerId);
    if (superseded) return;
    handle.root.visible = false;
    removeFromRoster();
  }

  /* ===================================================================================== */
  /*                                       Buildings                                       */
  /* ===================================================================================== */

  private setLogicalLevel(space: number, level: number): void {
    if (level <= 0) this.levels.delete(space);
    else this.levels.set(space, level);
  }

  private resetSlot(handle: BuildingHandle, active: boolean): void {
    const g = handle.group;
    g.visible = active;
    g.position.set(handle.x, handle.y, handle.z);
    g.rotation.set(0, handle.rotY, 0);
    g.scale.set(1, 1, 1);
  }

  private applySpaceInstant(space: number, level: number): void {
    const entry = this.buildingSlots.get(space);
    if (!entry) return;
    for (let i = 0; i < 4; i++) {
      const h = entry.houses[i];
      if (h) this.resetSlot(h, level < 5 && i < level);
    }
    if (entry.hotel) this.resetSlot(entry.hotel, level >= 5);
  }

  private applyAllBuildingsInstant(): void {
    for (const space of this.buildingSlots.keys()) {
      this.applySpaceInstant(space, this.levels.get(space) ?? 0);
    }
  }

  private animLift(tl: gsap.core.Timeline, handle: BuildingHandle, s: number, at: number): void {
    const g = handle.group;
    g.visible = true;
    g.position.set(handle.x, handle.y, handle.z);
    g.rotation.set(0, handle.rotY, 0);
    g.scale.set(1, 1, 1);
    tl.to(g.position, { y: handle.y + 1.5, duration: 0.34 * s, ease: 'power2.in' }, at);
    tl.to(g.scale, { x: 0.05, y: 0.05, z: 0.05, duration: 0.3 * s, ease: 'power2.in' }, at + 0.04 * s);
    tl.to(g.rotation, { y: handle.rotY + 0.9, duration: 0.34 * s, ease: 'power1.in' }, at);
    tl.call(
      () => {
        g.visible = false;
        g.position.set(handle.x, handle.y, handle.z);
        g.rotation.set(0, handle.rotY, 0);
        g.scale.set(1, 1, 1);
      },
      undefined,
      at + 0.34 * s,
    );
  }

  private animDrop(
    tl: gsap.core.Timeline,
    handle: BuildingHandle,
    s: number,
    at: number,
    height: number,
    fall: number,
    dustBase: number,
  ): void {
    const g = handle.group;
    // Nascosto finché non tocca a lui: nelle costruzioni multiple le case arrivano una alla volta.
    g.visible = false;
    g.position.set(handle.x, handle.y + height, handle.z);
    g.rotation.set(0, handle.rotY + 1.5, 0);
    g.scale.set(0.6, 0.6, 0.6);
    const fallDur = fall * s;
    const hit = at + fallDur;
    tl.set(g, { visible: true }, at);
    tl.to(g.scale, { x: 0.92, y: 1.16, z: 0.92, duration: fallDur * 0.8, ease: 'power2.out' }, at);
    tl.to(g.position, { y: handle.y, duration: fallDur, ease: 'power2.in' }, at);
    tl.to(g.rotation, { y: handle.rotY, duration: fallDur, ease: 'power2.out' }, at);
    tl.call(
      () => {
        this.effects?.dust([handle.x, handle.y + 0.04, handle.z], this.dustCount(dustBase));
        this.effects?.shockwave?.([handle.x, handle.y + 0.012, handle.z], dustBase > 8 ? 1.1 : 0.55);
      },
      undefined,
      hit,
    );
    // squash & settle
    tl.to(g.scale, { x: 1.24, y: 0.58, z: 1.24, duration: 0.07 * s, ease: 'power2.out' }, hit);
    tl.to(g.scale, { x: 1, y: 1, z: 1, duration: 0.42 * s, ease: 'elastic.out(1.1, 0.38)' }, hit + 0.07 * s);
    // tiny secondary hop
    tl.to(g.position, { y: handle.y + 0.13, duration: 0.1 * s, ease: 'power2.out' }, hit + 0.07 * s);
    tl.to(g.position, { y: handle.y, duration: 0.14 * s, ease: 'power2.in' }, hit + 0.17 * s);
  }

  /** Le quattro case si raccolgono al centro del lotto e l'albergo cresce al loro posto. */
  private animUpgradeToHotel(tl: gsap.core.Timeline, houses: readonly BuildingHandle[], hotel: BuildingHandle, s: number): void {
    const gather = 0.36 * s;
    houses.forEach((h, i) => {
      const g = h.group;
      g.visible = true;
      const at = i * 0.035 * s;
      tl.to(g.position, { x: hotel.x, z: hotel.z, duration: gather, ease: 'power2.in' }, at);
      tl.to(g.position, { y: h.y + 0.5, duration: gather * 0.5, ease: 'power2.out' }, at);
      tl.to(g.position, { y: h.y, duration: gather * 0.5, ease: 'power2.in' }, at + gather * 0.5);
      tl.to(g.scale, { x: 0.35, y: 0.35, z: 0.35, duration: gather, ease: 'power2.in' }, at);
      tl.set(g, { visible: false }, at + gather);
    });
    const rise = gather + 0.09 * s;
    const g = hotel.group;
    g.visible = false;
    g.position.set(hotel.x, hotel.y, hotel.z);
    g.rotation.set(0, hotel.rotY - 0.5, 0);
    g.scale.set(0.5, 0.04, 0.5);
    tl.set(g, { visible: true }, rise);
    tl.call(
      () => {
        this.effects?.dust([hotel.x, hotel.y + 0.06, hotel.z], this.dustCount(16));
        this.effects?.shockwave?.([hotel.x, hotel.y + 0.012, hotel.z], 1.25);
      },
      undefined,
      rise,
    );
    tl.to(g.scale, { x: 1, z: 1, duration: 0.3 * s, ease: 'back.out(1.8)' }, rise);
    tl.to(g.scale, { y: 1, duration: 0.75 * s, ease: 'elastic.out(1, 0.42)' }, rise);
    tl.to(g.rotation, { y: hotel.rotY, duration: 0.4 * s, ease: 'power2.out' }, rise);
    tl.call(() => this.effects?.confetti([hotel.x, hotel.y + 0.5, hotel.z], this.dustCount(26), 0.42), undefined, rise + 0.2 * s);
  }

  async dropBuilding(spaceIndex: number, level: 1 | 2 | 3 | 4 | 5): Promise<void> {
    if (!this.active) return;
    const space = clampSpace(spaceIndex);
    const target = clampLevel5(level);
    const old = this.levels.get(space) ?? 0;
    const entry = this.buildingSlots.get(space);
    if (!entry) {
      // Models not mounted yet (or non-street): keep logical state, resolved no-op.
      this.setLogicalLevel(space, target);
      return;
    }
    this.cancelEntry(this.buildingAnims.get(space));
    this.buildingAnims.delete(space);
    this.applySpaceInstant(space, old);
    if (old === target) return;

    const factor = this.speedFactor();
    if (factor === 0) {
      this.setLogicalLevel(space, target);
      this.applySpaceInstant(space, target);
      return;
    }

    const s = factor;
    this.setLogicalLevel(space, target);
    let superseded = false;

    const { promise, entry: animEntry } = this.startTimeline(
      (tl) => {
        let t = 0;
        if (target >= 5 && old < 5 && entry.hotel) {
          const houses = entry.houses.slice(0, Math.min(old, 4)).filter((h): h is BuildingHandle => !!h);
          this.animUpgradeToHotel(tl, houses, entry.hotel, s);
          return;
        }
        // 1) hotel removed (e.g. 5 -> 4 or 5 -> lower)
        if (old >= 5 && target < 5) {
          if (entry.hotel) this.animLift(tl, entry.hotel, s, 0);
          t = 0.24 * s;
        }
        // 2) houses removed (rare in dropBuilding, e.g. 5 -> 3 handled above; old > target while < 5)
        const removeList: number[] = [];
        if (old < 5) {
          const oldCount = Math.min(old, 4);
          const keep = Math.max(0, Math.min(target, oldCount));
          for (let k = oldCount - 1; k >= keep; k--) removeList.push(k);
        }
        removeList.forEach((k, j) => {
          const h = entry.houses[k];
          if (h) this.animLift(tl, h, s, t + j * 0.07 * s);
        });
        if (removeList.length > 0) t += (removeList.length - 1) * 0.07 * s + 0.3 * s;

        // 3) additions
        if (target < 5) {
          const addFrom = old >= 5 ? 0 : Math.min(old, target);
          let j = 0;
          for (let k = addFrom; k < target; k++) {
            const h = entry.houses[k];
            if (h) this.animDrop(tl, h, s, t + j * 0.09 * s, 4.2, 0.42, 7);
            j++;
          }
        }
      },
      () => {
        superseded = true;
        this.applySpaceInstant(space, this.levels.get(space) ?? 0);
      },
    );
    this.buildingAnims.set(space, animEntry);
    await promise;
    if (this.buildingAnims.get(space) === animEntry) this.buildingAnims.delete(space);
    if (!superseded) this.applySpaceInstant(space, target);
  }

  async removeBuilding(spaceIndex: number, newLevel: 0 | 1 | 2 | 3 | 4): Promise<void> {
    if (!this.active) return;
    const space = clampSpace(spaceIndex);
    const target = Math.max(0, Math.min(4, Math.trunc(newLevel)));
    const old = this.levels.get(space) ?? 0;
    const entry = this.buildingSlots.get(space);
    if (!entry) {
      this.setLogicalLevel(space, target);
      return;
    }
    this.cancelEntry(this.buildingAnims.get(space));
    this.buildingAnims.delete(space);
    this.applySpaceInstant(space, old);
    if (old === target) return;

    const factor = this.speedFactor();
    if (factor === 0) {
      this.setLogicalLevel(space, target);
      this.applySpaceInstant(space, target);
      return;
    }

    const s = factor;
    this.setLogicalLevel(space, target);
    let superseded = false;

    const { promise, entry: animEntry } = this.startTimeline(
      (tl) => {
        let t = 0;
        const hotelRemoved = old >= 5;
        if (hotelRemoved && entry.hotel) {
          this.animLift(tl, entry.hotel, s, 0);
          t = 0.22 * s;
        }
        if (old < 5) {
          let j = 0;
          for (let k = Math.min(old, 4) - 1; k >= target; k--) {
            const h = entry.houses[k];
            if (h) this.animLift(tl, h, s, t + j * 0.07 * s);
            j++;
          }
          if (j > 0) t += (j - 1) * 0.07 * s + 0.32 * s;
        }
        // Hotel sold (5 -> 4) or new houses needed: drop the houses of the new level
        const needDrop: number[] = [];
        if (hotelRemoved) {
          for (let k = 0; k < target; k++) needDrop.push(k);
        } else if (target > old) {
          for (let k = old; k < target; k++) needDrop.push(k);
        }
        needDrop.forEach((k, j) => {
          const h = entry.houses[k];
          if (h) this.animDrop(tl, h, s, t + j * 0.08 * s, 3.2, 0.3, 6);
        });
      },
      () => {
        superseded = true;
        this.applySpaceInstant(space, this.levels.get(space) ?? 0);
      },
    );
    this.buildingAnims.set(space, animEntry);
    await promise;
    if (this.buildingAnims.get(space) === animEntry) this.buildingAnims.delete(space);
    if (!superseded) this.applySpaceInstant(space, target);
  }

  /* ===================================================================================== */
  /*                                         Dice                                          */
  /* ===================================================================================== */

  private static faceQuat(value: number, spin: number, out: THREE.Quaternion): THREE.Quaternion {
    const n = FACE_NORMALS[value] ?? FACE_NORMALS[1]!;
    _v1.set(n[0], n[1], n[2]);
    out.setFromUnitVectors(_v1, UP);
    _q1.setFromAxisAngle(UP, spin);
    out.premultiply(_q1);
    return out;
  }

  private placeDiceInstant(faces: [number, number]): void {
    if (!this.diceHandles) return;
    for (let i = 0; i < 2; i++) {
      const h = this.diceHandles[i];
      const spot = DICE_SPOTS[i]!;
      h.root.position.set(spot.x, spot.y, spot.z);
      h.root.rotation.set(0, 0, 0);
      h.root.scale.set(1, 1, 1);
      StageController.faceQuat(faces[i] ?? 1, 0.6 + i * 0.85 + (faces[i] ?? 1) * 0.37, _q4);
      h.die.quaternion.copy(_q4);
    }
  }

  /** Suoni dei dadi: 'shake' mentre si agitano, 'land' quando toccano il tabellone. */
  setDiceSoundHandler(handler: ((kind: 'shake' | 'land') => void) | null): void {
    this.diceSound = handler;
  }

  /**
   * Posa dei dadi "in mano": davanti alla camera per chi tira, sospesi sul tabellone (`table`) per
   * chi guarda. La mano oscilla e i due dadi la seguono con un piccolo ritardo, rotolando piano.
   * `t` in secondi dall'inizio dello scuotimento, continua: il lancio può partire in ogni momento.
   */
  private handPose(i: number, t: number, table: HandAnchor | null, outPos: THREE.Vector3, outQuat: THREE.Quaternion): boolean {
    let gap: number;
    if (table) {
      gap = 0.52;
      outPos.copy(table.position);
      outQuat.copy(table.quaternion);
    } else {
      const view = this.camera?.getView();
      if (!view) return false;
      const slot = diceHandSlot(this.viewport);
      gap = slot.gap;
      outQuat.copy(view.quaternion);
      outPos
        .copy(view.position)
        .addScaledVector(_fwd.set(0, 0, -1).applyQuaternion(outQuat), slot.dist)
        .addScaledVector(_up.set(0, 1, 0).applyQuaternion(outQuat), slot.y);
    }
    _fwd.set(0, 0, -1).applyQuaternion(outQuat);
    _up.set(0, 1, 0).applyQuaternion(outQuat);
    _right.set(1, 0, 0).applyQuaternion(outQuat);
    const s = i === 0 ? -1 : 1;
    const ramp = Math.min(1, t / 0.45);
    const amp = ramp * ramp * (3 - 2 * ramp);
    const beat = t * SHAKE_BEAT - i * 0.55;
    const dx = s * gap + amp * (0.06 * Math.sin(beat * 0.5) - s * 0.035 * Math.sin(beat) + 0.02 * Math.sin(t * 6.1 + i * 2.1));
    const dy = s * 0.07 + amp * (0.13 * Math.sin(beat) + 0.03 * Math.sin(t * 8.7 + i * 1.7));
    const dz = amp * 0.06 * Math.cos(beat);
    outPos.addScaledVector(_fwd, dz).addScaledVector(_right, dx).addScaledVector(_up, dy);
    _e1.set(0.6 + t * 2.7 + amp * 0.16 * Math.sin(beat), s * (0.7 + t * 1.9), amp * 0.14 * Math.sin(beat * 0.5 + i));
    outQuat.multiply(_q1.setFromEuler(_e1));
    return true;
  }

  /** Porta i dadi in mano e li agita finché non parte il lancio o `shakeDice(false)`. */
  private startShake(table: HandAnchor | null = null): AnimEntry | null {
    const handles = this.diceHandles;
    if (!handles || !this.camera) return null;
    this.cancelEntry(this.diceAnim);
    const from = handles.map((h) => ({ p: h.root.position.clone(), q: h.die.quaternion.clone() }));
    const start = performance.now();
    const pos = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const clock = { t: 0 };
    const beatS = (Math.PI * 2) / SHAKE_BEAT;
    let nextSound = beatS / 2;
    const { entry } = this.startTimeline((tl) => {
      tl.to(clock, {
        t: 1,
        duration: 600,
        ease: 'none',
        onUpdate: () => {
          const t = (performance.now() - start) / 1000;
          const lift = Math.min(1, t / 0.38);
          const k = lift * lift * (3 - 2 * lift);
          for (let i = 0; i < 2; i++) {
            if (!this.handPose(i, t, table, pos, q)) return;
            const h = handles[i]!;
            h.root.position.lerpVectors(from[i]!.p, pos, k);
            h.die.quaternion.slerpQuaternions(from[i]!.q, q, k);
          }
          if (t >= nextSound) {
            nextSound = t + beatS;
            this.diceSound?.('shake');
          }
        },
      });
    });
    this.diceAnim = entry;
    this.shaking = { entry, start, rest: from };
    return entry;
  }

  /**
   * Chi ha il turno tiene premuto il tasto: i dadi salgono vicino allo schermo e si agitano.
   * `false` li rimette dov'erano (lancio annullato o rifiutato dal server).
   */
  shakeDice(on: boolean): void {
    if (!this.active || this.speedFactor() === 0) return;
    const current = this.shaking && this.shaking.entry === this.diceAnim ? this.shaking : null;
    if (on) {
      if (!current && !this.diceAnim) this.startShake();
      return;
    }
    const handles = this.diceHandles;
    if (!current || !handles) return;
    current.entry.kill();
    this.shaking = null;
    this.diceAnim = null;
    const { rest } = current;
    const settle = (): void => {
      for (let i = 0; i < 2; i++) {
        handles[i]!.root.position.copy(rest[i]!.p);
        handles[i]!.die.quaternion.copy(rest[i]!.q);
      }
    };
    const { promise, entry } = this.startTimeline((tl) => {
      for (let i = 0; i < 2; i++) {
        const h = handles[i]!;
        const p = h.root.position.clone();
        const q = h.die.quaternion.clone();
        const k = { u: 0 };
        tl.to(k, {
          u: 1,
          duration: 0.3,
          ease: 'power2.in',
          onUpdate: () => {
            h.root.position.lerpVectors(p, rest[i]!.p, k.u);
            h.die.quaternion.slerpQuaternions(q, rest[i]!.q, k.u);
          },
        }, 0);
      }
    }, settle);
    this.diceAnim = entry;
    void promise.then(() => {
      if (this.diceAnim !== entry) return;
      this.diceAnim = null;
      settle();
    });
  }

  async rollDice(dice: [number, number], playerId: PlayerId, opts?: { inJail?: boolean }): Promise<void> {
    if (!this.active) return;
    const handles = this.diceHandles;
    if (!handles) return;
    const inJail = !!opts?.inJail;

    const d0 = Math.max(1, Math.min(6, Math.trunc(dice?.[0] ?? 1)));
    const d1 = Math.max(1, Math.min(6, Math.trunc(dice?.[1] ?? 1)));
    const values: [number, number] = [d0, d1];
    const spots = inJail ? JAIL_DICE_SPOTS : DICE_SPOTS;
    const seq = ++this.diceRollSeq;

    const targets: [THREE.Quaternion, THREE.Quaternion] = [new THREE.Quaternion(), new THREE.Quaternion()];
    for (let i = 0; i < 2; i++) {
      const spin = (seq * 1.31 + i * 2.17 + values[i]! * 0.43) % (Math.PI * 2);
      StageController.faceQuat(values[i]!, spin, targets[i]!);
    }
    const ends: [WorldSpot, WorldSpot] = [0, 1].map((i) => ({
      x: spots[i]!.x + (((seq * 7 + i * 5) % 7) - 3) * 0.045,
      y: spots[i]!.y,
      z: spots[i]!.z + (((seq * 5 + i * 3) % 5) - 2) * 0.055,
    })) as [WorldSpot, WorldSpot];
    const placeFinal = (): void => {
      for (let i = 0; i < 2; i++) {
        const h = handles[i]!;
        h.root.position.set(ends[i]!.x, ends[i]!.y, ends[i]!.z);
        h.root.rotation.set(0, 0, 0);
        h.root.scale.set(1, 1, 1);
        h.die.quaternion.copy(targets[i]!);
      }
    };

    const s = this.speedFactor();
    const view = this.camera?.getView();
    // Si lancia in avanti rispetto a chi guarda, con un filo di diagonale.
    _fwd.set(0, 0, -1);
    if (view) _fwd.applyQuaternion(view.quaternion);
    const heading = headingYaw(_fwd.x, _fwd.z) + (((seq * 37) % 10) - 4.5) * 0.06;
    const plan = s === 0 || !view ? null : planThrow(seq * 13 + d0 * 7 + d1, DIE_SIZE, DIE_RADIUS, ends, heading, DICE_MAX_RUN);
    if (!plan) {
      this.cancelEntry(this.diceAnim);
      this.diceAnim = null;
      this.shaking = null;
      placeFinal();
      this.diceSound?.('land');
      return;
    }

    // 1) in mano: se il tasto li stava già agitando si prosegue da lì, altrimenti si raccolgono ora.
    //    Il primo piano è solo di chi tira; gli altri li vedono agitarsi sul tabellone, da dove partiranno.
    let shake = this.shaking && this.shaking.entry === this.diceAnim ? this.shaking : null;
    if (!shake) {
      let table: HandAnchor | null = null;
      if (playerId !== this.myId) {
        const run = Math.max(plan.throws[0].end.x, plan.throws[1].end.x) + 0.3;
        table = {
          position: new THREE.Vector3(
            (ends[0].x + ends[1].x) / 2 - Math.cos(heading) * run,
            ends[0].y + TABLE_SHAKE_Y,
            (ends[0].z + ends[1].z) / 2 + Math.sin(heading) * run,
          ),
          // -Z locale (avanti) lungo la direzione del lancio
          quaternion: new THREE.Quaternion().setFromAxisAngle(UP, heading - Math.PI / 2),
        };
      }
      this.startShake(table);
      shake = this.shaking;
    }
    if (shake) {
      const { entry } = shake;
      const left = SHAKE_MIN_S * s - (performance.now() - shake.start) / 1000;
      if (left > 0) {
        const wait = this.startTimeline((tl) => tl.to({}, { duration: left }));
        await wait.promise;
      }
      // sincronizzazione o nuovo lancio nel frattempo: quello che c'è in scena non è più nostro
      if (seq !== this.diceRollSeq || this.diceAnim !== entry) return;
      entry.kill();
      this.shaking = null;
    }

    // 2) lancio: arco dalla mano al punto da cui parte la simulazione, poi rimbalzi fino a fermarsi
    const turn = new THREE.Quaternion().setFromAxisAngle(UP, heading);
    const cos = Math.cos(heading);
    const sin = Math.sin(heading);
    const toss = TOSS_S * s;
    const pos = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const { promise, entry } = this.startTimeline((tl) => {
      for (let i = 0; i < 2; i++) {
        const h = handles[i]!;
        const sim = plan.throws[i]!;
        const end = ends[i]!;
        // La faccia finita in cima alla simulazione diventa quella estratta dal server.
        sim.sample(sim.duration, pos, q);
        const { axis } = topAxis(q);
        const n = FACE_NORMALS[values[i]!] ?? FACE_NORMALS[1]!;
        const relabel = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(n[0], n[1], n[2]), axis);
        const qEnd = turn.clone().multiply(q).multiply(relabel);
        // residuo d'inclinazione (frazioni di grado): lo si azzera negli ultimi istanti
        const top = new THREE.Vector3(n[0], n[1], n[2]).applyQuaternion(qEnd);
        targets[i]!.setFromUnitVectors(top, UP).multiply(qEnd);

        const simPose = (time: number, outPos: THREE.Vector3, outQuat: THREE.Quaternion): void => {
          sim.sample(time, pos, q);
          const x = pos.x - sim.end.x;
          const z = pos.z - sim.end.z;
          outPos.set(end.x + x * cos + z * sin, end.y + pos.y, end.z - x * sin + z * cos);
          outQuat.copy(turn).multiply(q).multiply(relabel);
        };

        const p0 = h.root.position.clone();
        const q0 = h.die.quaternion.clone();
        const p1 = new THREE.Vector3();
        const q1 = new THREE.Quaternion();
        const pd = new THREE.Vector3();
        const qd = new THREE.Quaternion();
        const dt = 0.03;
        simPose(0, p1, q1);
        simPose(dt, pd, qd);
        // velocità e rotazione iniziali della simulazione: l'arco le raggiunge senza strappi
        const v1 = pd.sub(p1).divideScalar(dt).multiplyScalar(TOSS_S);
        const v0 = p1.clone().sub(p0).multiplyScalar(0.7).addScaledVector(UP, 2.2);
        const step = qd.multiply(q1.clone().invert());
        const angle = 2 * Math.acos(Math.max(-1, Math.min(1, step.w)));
        const spinAxis = new THREE.Vector3(step.x, step.y, step.z);
        const omega = spinAxis.lengthSq() > 1e-9 ? angle / dt : 0;
        spinAxis.normalize();
        const back = new THREE.Quaternion();
        const arc = { u: 0 };
        tl.to(arc, {
          u: 1,
          duration: toss,
          ease: 'none',
          onUpdate: () => {
            const u = arc.u;
            const u2 = u * u;
            const u3 = u2 * u;
            h.root.position
              .copy(p0).multiplyScalar(2 * u3 - 3 * u2 + 1)
              .addScaledVector(v0, u3 - 2 * u2 + u)
              .addScaledVector(p1, 3 * u2 - 2 * u3)
              .addScaledVector(v1, u3 - u2);
            back.setFromAxisAngle(spinAxis, omega * (u - 1) * TOSS_S).multiply(q1);
            h.die.quaternion.copy(q0).slerp(back, Math.min(1, u * 1.6));
          },
        }, 0);

        const fly = { t: 0 };
        tl.to(fly, {
          t: sim.duration,
          duration: sim.duration * s,
          ease: 'none',
          onUpdate: () => {
            simPose(fly.t, h.root.position, h.die.quaternion);
            const late = (fly.t - sim.duration * 0.85) / (sim.duration * 0.15);
            if (late > 0) h.die.quaternion.slerp(targets[i]!, Math.min(1, late));
          },
        }, toss);
        for (const [k, hit] of sim.hits.slice(0, 3).entries()) {
          const x = hit.x - sim.end.x;
          const z = hit.z - sim.end.z;
          tl.call(
            () => {
              if (k === 0) this.diceSound?.('land');
              this.effects?.dust([end.x + x * cos + z * sin, BOARD_TOP_Y + 0.03, end.z - x * sin + z * cos], this.dustCount(3));
            },
            undefined,
            toss + hit.t * s,
          );
        }
      }
    });
    this.diceAnim = entry;
    await promise;
    if (this.diceAnim === entry) this.diceAnim = null;
    if (seq === this.diceRollSeq) placeFinal();
  }

  /* ===================================================================================== */
  /*                                   Cards & deed                                        */
  /* ===================================================================================== */

  private disposeCardTextures(): void {
    for (const t of this.cardTextures) t.dispose();
    this.cardTextures = [];
  }

  /** Reading textures always get high anisotropy so the large card stays crisp when read up close. */
  private readingAnisotropy(): number {
    return Math.max(8, QUALITY_SETTINGS[this.resolvedQuality].anisotropy);
  }

  private createCardTextures(deck: DeckId, faceUp: boolean, cardId?: string | null): { front: THREE.Texture | null; back: THREE.Texture | null } {
    const aniso = this.readingAnisotropy();
    const backTex = textureFromCanvas(cardBackCanvasFor(this.art, this.theme, deck), aniso);
    let frontTex: THREE.Texture | null = null;
    if (faceUp && cardId) {
      const cards: GameCard[] = this.theme.cards?.[deck] ?? [];
      const card = cards.find((c) => c.id === cardId) ?? null;
      if (card) frontTex = textureFromCanvas(cardFrontCanvasFor(this.art, this.theme, card), aniso);
    }
    if (backTex) this.cardTextures.push(backTex);
    if (frontTex) this.cardTextures.push(frontTex);
    return { front: frontTex, back: backTex };
  }

  private applyCardTextures(front: THREE.Texture | null, back: THREE.Texture | null, deck: DeckId): void {
    const h = this.cardHandle;
    if (!h) return;
    h.frontMat.map = front ?? back;
    h.frontMat.needsUpdate = true;
    h.frontMat.opacity = 1;
    h.backMat.map = back;
    h.backMat.needsUpdate = true;
    h.backMat.opacity = 1;
    h.glowMat.color.set(deck === 'chance' ? '#ffb056' : '#6db9ff');
  }

  private hideCardInstant(): void {
    this.cancelEntry(this.cardAnim);
    this.cardAnim = null;
    this.cardPhase = 'hidden';
    const h = this.cardHandle;
    if (h) {
      h.group.visible = false;
      h.frontMat.map = null;
      h.frontMat.needsUpdate = true;
      h.frontMat.opacity = 1;
      h.backMat.map = null;
      h.backMat.needsUpdate = true;
      h.backMat.opacity = 1;
    }
    this.disposeCardTextures();
  }

  private deckTopWorld(deck: DeckId): { pos: THREE.Vector3; quat: THREE.Quaternion } {
    const spot = deckSpot(deck);
    return {
      pos: new THREE.Vector3(spot.x, BOARD_TOP_Y + 0.222, spot.z),
      quat: deckCardQuaternion(deck),
    };
  }

  private liftDeckTop(deck: DeckId, s: number): void {
    const dh = this.deckHandles[deck];
    if (!dh || s <= 0) return;
    this.cancelEntry(this.deckAnim);
    const { entry } = this.startTimeline((tl) => {
      tl.to(dh.top.position, { y: dh.restY + 0.3, duration: 0.26 * s, ease: 'power2.out' }, 0);
      tl.to(dh.top.position, { y: dh.restY, duration: 0.42 * s, ease: 'power2.inOut' }, 0.62 * s);
    });
    this.deckAnim = entry;
  }

  private settleDeckTopInstant(): void {
    this.cancelEntry(this.deckAnim);
    this.deckAnim = null;
    for (const deck of ['chance', 'community'] as const) {
      const dh = this.deckHandles[deck];
      if (dh) dh.top.position.y = dh.restY;
    }
  }

  private settleDeckTopAnimated(deck: DeckId, s: number): void {
    const dh = this.deckHandles[deck];
    if (!dh || s <= 0) {
      this.settleDeckTopInstant();
      return;
    }
    this.cancelEntry(this.deckAnim);
    dh.top.position.y = dh.restY;
    const { entry } = this.startTimeline((tl) => {
      tl.to(dh.top.position, { y: dh.restY + 0.09, duration: 0.12 * s, ease: 'power2.out' }, 0);
      tl.to(dh.top.position, { y: dh.restY, duration: 0.28 * s, ease: 'bounce.out' }, 0.12 * s);
    });
    this.deckAnim = entry;
  }

  async presentCard(deck: DeckId, faceUp: boolean, cardId?: string | null): Promise<void> {
    if (!this.active) return;
    const h = this.cardHandle;
    const cam = this.camera;
    if (!h || !cam) return;

    // Mutual exclusion in the reading slot: a deed/contract is dismissed instantly.
    this.hideDeedInstant();

    const prevPhase = this.cardPhase;
    this.cancelEntry(this.cardAnim);
    this.cardAnim = null;
    this.cancelEntry(this.deckAnim);
    this.deckAnim = null;

    this.disposeCardTextures();
    const { front, back } = this.createCardTextures(deck, faceUp, cardId);
    this.applyCardTextures(front, back, deck);
    this.currentCardDeck = deck;

    const startDeck = this.deckTopWorld(deck);
    const endPos = new THREE.Vector3();
    const endQuat = new THREE.Quaternion();
    const endScale = this.readingSlotTransform(endPos, endQuat) || 1;

    const factor = this.speedFactor();
    h.group.visible = true;

    if (factor === 0) {
      h.group.position.copy(endPos);
      h.group.quaternion.copy(endQuat);
      h.group.scale.setScalar(endScale);
      this.cardPhase = 'shown';
      this.cardShownAt = performance.now();
      this.cardAnim = null;
      return;
    }

    const s = factor;
    const wasVisible = prevPhase === 'shown' || prevPhase === 'flyingIn' || prevPhase === 'flyingOut';
    const startPos = wasVisible ? h.group.position.clone() : startDeck.pos.clone();
    const startQuat = wasVisible ? h.group.quaternion.clone() : startDeck.quat.clone();
    const startScale = wasVisible ? Math.max(0.2, h.group.scale.x) : endScale * 0.55;
    const ctrl = startPos.clone().lerp(endPos, 0.5).add(new THREE.Vector3(0, 1.65, 0));

    h.group.position.copy(startPos);
    h.group.quaternion.copy(startQuat);
    h.group.scale.setScalar(startScale);
    this.cardPhase = 'flyingIn';
    this.liftDeckTop(deck, s);

    const u = { t: 0 };
    let superseded = false;
    const { promise, entry } = this.startTimeline(
      (tl) => {
        tl.to(
          u,
          {
            t: 1,
            duration: 0.82 * s,
            ease: 'power2.inOut',
            onUpdate: () => {
              const t = u.t;
              const a = (1 - t) * (1 - t);
              const b = 2 * (1 - t) * t;
              const c = t * t;
              h.group.position.set(
                a * startPos.x + b * ctrl.x + c * endPos.x,
                a * startPos.y + b * ctrl.y + c * endPos.y,
                a * startPos.z + b * ctrl.z + c * endPos.z,
              );
              h.group.quaternion.slerpQuaternions(startQuat, endQuat, t);
              const sc =
                t < 0.72
                  ? lerp(startScale, endScale * 1.04, t / 0.72)
                  : lerp(endScale * 1.04, endScale, (t - 0.72) / 0.28);
              h.group.scale.setScalar(sc);
            },
          },
          0,
        );
      },
      () => {
        superseded = true;
      },
    );
    this.cardAnim = entry;
    await promise;
    if (this.cardAnim === entry) this.cardAnim = null;
    if (superseded) return;
    h.group.position.copy(endPos);
    h.group.quaternion.copy(endQuat);
    h.group.scale.setScalar(endScale);
    this.cardPhase = 'shown';
    this.cardShownAt = performance.now();
  }

  async dismissCard(): Promise<void> {
    if (!this.active) return;
    const h = this.cardHandle;
    const cam = this.camera;
    if (!h || this.cardPhase === 'hidden') {
      this.settleDeckTopInstant();
      return;
    }
    const deck = this.currentCardDeck;
    this.cancelEntry(this.cardAnim);
    this.cardAnim = null;

    const factor = this.speedFactor();
    if (factor === 0 || !cam) {
      this.hideCardInstant();
      this.settleDeckTopInstant();
      return;
    }

    const s = factor;
    const end = this.deckTopWorld(deck);
    const startPos = h.group.position.clone();
    const startQuat = h.group.quaternion.clone();
    const startScale = Math.max(0.2, h.group.scale.x);
    const ctrl = startPos.clone().lerp(end.pos, 0.5).add(new THREE.Vector3(0, 1.3, 0));
    this.cardPhase = 'flyingOut';

    const u = { t: 0 };
    let superseded = false;
    const { promise, entry } = this.startTimeline(
      (tl) => {
        tl.to(
          u,
          {
            t: 1,
            duration: 0.6 * s,
            ease: 'power2.inOut',
            onUpdate: () => {
              const t = u.t;
              const a = (1 - t) * (1 - t);
              const b = 2 * (1 - t) * t;
              const c = t * t;
              h.group.position.set(
                a * startPos.x + b * ctrl.x + c * end.pos.x,
                a * startPos.y + b * ctrl.y + c * end.pos.y,
                a * startPos.z + b * ctrl.z + c * end.pos.z,
              );
              h.group.quaternion.slerpQuaternions(startQuat, end.quat, t);
              h.group.scale.setScalar(lerp(startScale, Math.min(0.82, startScale * 0.8), t));
            },
          },
          0,
        );
      },
      () => {
        superseded = true;
      },
    );
    this.cardAnim = entry;
    await promise;
    if (this.cardAnim === entry) this.cardAnim = null;
    if (superseded) return;
    this.hideCardInstant();
    this.settleDeckTopAnimated(deck, s);
  }

  /** Hide the deed immediately, cancelling any open/close/showDeed animation and freeing the slot. */
  private hideDeedInstant(): void {
    this.cancelEntry(this.deedAnimEntry);
    this.deedAnimEntry = null;
    this.deedVisible = false;
    this.deedPersistent = false;
    this.deedSpace = null;
    this.deedState.pop = 1;
    this.deedState.alpha = 1;
    this.deedState.rise = 0;
    this.deedState.side = 0;
    this.deedState.stamp = 0;
    const h = this.deedHandle;
    if (h) {
      h.group.visible = false;
      h.mat.opacity = 1;
      h.mat.transparent = true;
      h.backMat.opacity = 1;
      h.backMat.transparent = true;
    }
  }

  private getDeedTexture(spaceIndex: number): THREE.Texture | null {
    const cached = this.deedTextures.get(spaceIndex);
    if (cached) return cached;
    const space = this.theme.spaces?.[spaceIndex];
    if (!space) return null;
    const aniso = this.readingAnisotropy();
    const canvas = deedCanvasFor(this.art, this.theme, space);
    const tex = textureFromCanvas(canvas, aniso);
    if (tex) this.deedTextures.set(spaceIndex, tex);
    return tex;
  }

  /**
   * Persistent contract in the reading slot (purchase / auction / consultation): stays visible
   * until closeDeed() or presentCard(). Mutually exclusive with the event card slot. Resolves
   * after the short intro pop-in (immediately with speed 0 / reduced motion).
   */
  async openDeed(spaceIndex: number): Promise<void> {
    if (!this.active) return;
    const h = this.deedHandle;
    const cam = this.camera;
    const space = clampSpace(spaceIndex);

    // Mutual exclusion: an event card currently in the slot is dismissed instantly.
    this.cancelEntry(this.deckAnim);
    this.deckAnim = null;
    if (this.cardPhase !== 'hidden') {
      this.hideCardInstant();
      this.settleDeckTopInstant();
    }
    this.cancelEntry(this.deedAnimEntry);
    this.deedAnimEntry = null;
    this.deedPersistent = false;
    this.deedVisible = false;

    const tex = this.getDeedTexture(space);
    if (!h || !cam || !tex) return;

    h.mat.map = tex;
    h.mat.needsUpdate = true;
    this.deedSpace = space;
    this.deedVisible = true;
    this.deedPersistent = true;
    h.group.visible = true;

    const st = this.deedState;
    st.side = 0;
    st.stamp = 0;
    const factor = this.speedFactor();
    if (factor === 0) {
      st.pop = 1;
      st.alpha = 1;
      st.rise = 0;
      return;
    }
    const s = factor;
    st.pop = 0.9;
    st.alpha = 0;
    st.rise = -0.18;
    let superseded = false;
    const { promise, entry } = this.startTimeline(
      (tl) => {
        tl.to(st, { pop: 1, alpha: 1, rise: 0, duration: 0.34 * s, ease: 'power3.out' }, 0);
      },
      () => {
        superseded = true;
      },
    );
    this.deedAnimEntry = entry;
    await promise;
    if (this.deedAnimEntry === entry) this.deedAnimEntry = null;
    if (superseded) return;
    st.pop = 1;
    st.alpha = 1;
    st.rise = 0;
  }

  /** Hide the persistent contract (or a running showDeed) in the reading slot. */
  async closeDeed(): Promise<void> {
    if (!this.active) return;
    this.cancelEntry(this.deedAnimEntry);
    this.deedAnimEntry = null;
    this.deedPersistent = false;
    const h = this.deedHandle;
    if (!this.deedVisible || !h) {
      this.hideDeedInstant();
      return;
    }
    const factor = this.speedFactor();
    if (factor === 0) {
      this.hideDeedInstant();
      return;
    }
    const s = factor;
    const st = this.deedState;
    let superseded = false;
    const { promise, entry } = this.startTimeline(
      (tl) => {
        tl.to(st, { alpha: 0, pop: 0.94, rise: -0.1, duration: 0.22 * s, ease: 'power2.in' }, 0);
        tl.call(
          () => {
            h.group.visible = false;
          },
          undefined,
          0.22 * s,
        );
      },
      () => {
        superseded = true;
      },
    );
    this.deedAnimEntry = entry;
    await promise;
    if (this.deedAnimEntry === entry) this.deedAnimEntry = null;
    if (superseded) return;
    this.hideDeedInstant();
  }

  /**
   * Contratto appena comprato. Se è già aperto al centro scivola di lato da dov'è, altrimenti entra
   * direttamente dal bordo: non riappare mai al centro. Di lato riceve il timbro "Acquistato! da te / da Luca" ed esce.
   */
  async showDeed(spaceIndex: number, playerId: PlayerId): Promise<void> {
    if (!this.active) return;
    const h = this.deedHandle;
    const cam = this.camera;
    if (!h || !cam) return;
    const buyer = this.tokenState.get(playerId);
    this.deedBuyer = {
      mine: playerId === this.myId,
      name: buyer?.name ?? '',
      color: buyer?.color ?? '#46515c',
    };
    const space = clampSpace(spaceIndex);
    const alreadyOpen = this.deedVisible && this.deedSpace === space;
    this.cancelEntry(this.deedAnimEntry);
    this.deedAnimEntry = null;
    this.deedPersistent = false;
    this.deedVisible = false;
    const factor = this.speedFactor();
    const tex = factor === 0 ? null : this.getDeedTexture(space);
    if (!tex) {
      this.hideDeedInstant();
      return;
    }

    const s = factor;
    h.mat.map = tex;
    h.mat.needsUpdate = true;
    this.deedSpace = space;
    this.deedVisible = true;
    h.group.visible = true;
    const st = this.deedState;
    st.stamp = 0;
    if (!alreadyOpen) {
      st.pop = 1;
      st.alpha = 0;
      st.rise = 0;
      st.side = 1.3;
    }

    let superseded = false;
    const { promise, entry } = this.startTimeline(
      (tl) => {
        const slide = 0.6 * s;
        tl.to(st, { side: 1, pop: 1, alpha: 1, rise: 0, duration: slide, ease: alreadyOpen ? 'power3.inOut' : 'power3.out' }, 0);
        tl.to(st, { stamp: 1, duration: 0.3 * s, ease: 'back.out(2)' }, slide);
        tl.to(st, { side: 1.3, alpha: 0, duration: 0.35 * s, ease: 'power2.in' }, slide + 1.5 * s);
      },
      () => {
        superseded = true;
      },
    );
    this.deedAnimEntry = entry;
    await promise;
    if (this.deedAnimEntry === entry) this.deedAnimEntry = null;
    if (superseded) return;
    this.hideDeedInstant();
  }

  /* ===================================================================================== */
  /*                                         Money                                         */
  /* ===================================================================================== */

  private pickBanknote(amount: number) {
    const list = [...(this.theme.banknotes ?? [])].sort((a, b) => a.value - b.value);
    if (list.length === 0) return null;
    let pick = list[0]!;
    for (const def of list) {
      if (def.value <= amount) pick = def;
    }
    return pick;
  }

  private getBanknoteTexture(amount: number): THREE.Texture | null {
    const def = this.pickBanknote(amount);
    const key = def ? def.value : -1;
    const cached = this.banknoteTextures.get(key);
    if (cached) return cached;
    const aniso = QUALITY_SETTINGS[this.resolvedQuality].anisotropy;
    const canvas = def
      ? banknoteCanvasFor(this.art, this.theme, def)
      : (safeCall(() => this.art?.banknote({ value: amount, color: '#3c7a52', accent: '#f2e6c8' })) ?? null);
    const usable = isUsableCanvas(canvas) && canvas.width >= 128 ? canvas : null;
    const tex = usable
      ? textureFromCanvas(usable, aniso)
      : textureFromCanvas(this.art?.banknote({ value: amount, color: '#3c7a52', accent: '#f2e6c8' }) ?? null, 1);
    if (tex) this.banknoteTextures.set(key, tex);
    return tex;
  }

  private moneyPoint(party: MoneyParty): { x: number; y: number; z: number } {
    if (party === 'bank') return { x: BANK_POS.x, y: BANK_TOP_Y + 0.45, z: BANK_POS.z };
    if (party === 'pot') return { x: POT_POS.x, y: 0.45, z: POT_POS.z };
    const handle = this.tokenHandles.get(party);
    if (handle) {
      const p = handle.root.position;
      return { x: p.x, y: p.y + 0.62, z: p.z };
    }
    const st = this.tokenState.get(party);
    if (st) {
      const spot = tokenSpot(st.space, st.seat, st.inJail);
      return { x: spot.x, y: spot.y + 0.62, z: spot.z };
    }
    return { x: BANK_POS.x, y: BANK_TOP_Y + 0.45, z: BANK_POS.z };
  }

  private allocMoneySlots(n: number): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.moneySlots.length && out.length < n; i++) {
      if (!this.moneySlots[i]!.busy) out.push(i);
    }
    return out;
  }

  private clearMoney(): void {
    for (const slot of this.moneySlots) {
      slot.busy = false;
      slot.handle.mesh.visible = false;
      slot.handle.mesh.scale.setScalar(1);
    }
  }

  /** Cifre che salgono sopra le pedine di chi paga e di chi incassa, con un piccolo balzo di chi incassa. */
  private showAmounts(from: MoneyParty, to: MoneyParty, amount: number, s: number): void {
    const label = (party: MoneyParty, sign: '+' | '−', delay: number): void => {
      if (party === 'bank' || party === 'pot') return;
      this.effects?.amount?.(this.moneyPoint(party), `${sign}${this.theme.labels?.currency || '€'} ${String(amount).replace(/\B(?=(\d{3})+$)/g, '.')}`, sign === '+', delay, 1.5 * s);
    };
    label(from, '−', 0);
    label(to, '+', 0.6 * s);
    const handle = to === 'bank' || to === 'pot' ? undefined : this.tokenHandles.get(to);
    if (handle && !this.tokenAnims.has(to)) {
      this.startTimeline((tl) => {
        tl.to(handle.body.scale, { x: 0.9, y: 1.2, z: 0.9, duration: 0.12 * s, ease: 'power2.out' }, 0.75 * s);
        tl.to(handle.body.scale, { x: 1, y: 1, z: 1, duration: 0.4 * s, ease: 'elastic.out(1, 0.4)' }, 0.87 * s);
      }, () => handle.body.scale.set(1, 1, 1));
    }
  }

  async flyMoney(from: MoneyParty, to: MoneyParty, amount: number): Promise<void> {
    if (!this.active) return;
    if (from === to || !(amount > 0)) return;
    if (this.moneySlots.length === 0) return;
    const factor = this.speedFactor();
    if (factor === 0) return;

    const a = this.moneyPoint(from);
    const b = this.moneyPoint(to);
    const tex = this.getBanknoteTexture(amount);
    if (!tex) return;

    const maxNotes = this.resolvedQuality === 'low' ? 4 : this.resolvedQuality === 'medium' ? 6 : 8;
    let n = amount < 30 ? 3 : amount < 120 ? 4 : amount < 400 ? 5 : amount < 1000 ? 6 : 8;
    n = Math.min(n, maxNotes);
    const indices = this.allocMoneySlots(n);
    if (indices.length === 0) return;

    const s = factor;
    this.showAmounts(from, to, amount, s);
    const rnd = mulberry32((this.moneySeq++ * 2654435761) >>> 0);
    for (const idx of indices) this.moneySlots[idx]!.busy = true;

    const { promise } = this.startTimeline(
      (tl) => {
        indices.forEach((idx, i) => {
          const slot = this.moneySlots[idx]!;
          const h = slot.handle;
          if (h.mat.map !== tex) {
            h.mat.map = tex;
            h.mat.needsUpdate = true;
          }
          const jitter = () => (rnd() - 0.5) * 0.4;
          const start = { x: a.x + jitter(), y: a.y + rnd() * 0.12, z: a.z + jitter() };
          const end = { x: b.x + jitter() * 0.6, y: b.y + rnd() * 0.08, z: b.z + jitter() * 0.6 };
          const ctrl = {
            x: (start.x + end.x) / 2 + jitter(),
            y: Math.max(start.y, end.y) + 1.5 + rnd() * 1.15,
            z: (start.z + end.z) / 2 + jitter(),
          };
          const dur = (0.72 + rnd() * 0.16) * s;
          const delay = i * 0.055 * s;
          const rx = rnd() * Math.PI * 2;
          const ry = (rnd() - 0.5) * 6;
          const rz = (rnd() - 0.5) * 3.5;
          const sx = (rnd() - 0.5) * 2.4;
          const sy = (rnd() - 0.5) * 3.2;
          h.mesh.visible = true;
          h.mesh.scale.setScalar(1);
          h.mesh.position.set(start.x, start.y, start.z);
          const st = { u: 0 };
          tl.to(
            st,
            {
              u: 1,
              duration: dur,
              ease: 'power1.inOut',
              onUpdate: () => {
                const u = st.u;
                const k = 1 - u;
                h.mesh.position.set(
                  k * k * start.x + 2 * k * u * ctrl.x + u * u * end.x,
                  k * k * start.y + 2 * k * u * ctrl.y + u * u * end.y,
                  k * k * start.z + 2 * k * u * ctrl.z + u * u * end.z,
                );
                h.mesh.rotation.set(rx + sx * u * Math.PI, ry * u, rz * u);
                const sc = u > 0.86 ? 1 - ((u - 0.86) / 0.14) * 0.82 : 1;
                h.mesh.scale.setScalar(Math.max(0.05, sc));
              },
              onComplete: () => {
                h.mesh.visible = false;
                slot.busy = false;
              },
            },
            delay,
          );
        });
      },
      () => {
        for (const idx of indices) {
          const slot = this.moneySlots[idx];
          if (slot) {
            slot.busy = false;
            slot.handle.mesh.visible = false;
          }
        }
      },
    );
    await promise;
  }

  /* ===================================================================================== */
  /*                                      Celebration                                      */
  /* ===================================================================================== */

  private resetCelebrateLight(): void {
    const light = this.celebrateLight?.light;
    if (!light) return;
    gsap.killTweensOf(light);
    light.intensity = 0;
  }

  async celebrate(winnerId: PlayerId): Promise<void> {
    if (!this.active) return;
    const factor = this.speedFactor();
    if (factor === 0) return;
    const s = factor;
    this.sceneMode = 'gameover';
    if (this.cameraMode !== 'free') {
      this.dynamicFocus = null;
      void this.moveCamera(this.modePose(), 1100, { overview: true });
    }

    const light = this.celebrateLight?.light;
    if (light) {
      gsap.killTweensOf(light);
      light.intensity = 0;
      gsap.to(light, { intensity: 210, duration: 0.55 * s, ease: 'power2.out' });
    }

    const winners = this.tokenHandles.get(winnerId);
    const total = Math.round(200 * Math.max(0.45, this.particleFactor()));
    let superseded = false;
    const baseY = winners ? winners.root.position.y : 0;

    const { promise, entry } = this.startTimeline(
      (tl) => {
        tl.call(() => this.effects?.confetti([0, 6.0, 0], Math.round(total * 0.45), 1), undefined, 0.02 * s);
        tl.call(() => this.effects?.confetti([-5.0, 5.2, 3.2], Math.round(total * 0.28), 0.85), undefined, 0.3 * s);
        tl.call(() => this.effects?.confetti([5.0, 5.2, 3.2], Math.round(total * 0.28), 0.85), undefined, 0.55 * s);
        if (winners) {
          tl.to(winners.root.scale, { x: 1.24, y: 1.15, z: 1.24, duration: 0.18 * s, ease: 'power2.out' }, 0.25 * s);
          tl.to(winners.root.scale, { x: 1, y: 1, z: 1, duration: 0.5 * s, ease: 'elastic.out(1, 0.4)' }, 0.43 * s);
          tl.to(winners.root.position, { y: baseY + 0.45, duration: 0.22 * s, ease: 'power2.out' }, 0.25 * s);
          tl.to(winners.root.position, { y: baseY, duration: 0.3 * s, ease: 'bounce.out' }, 0.47 * s);
        }
        tl.to({}, { duration: 1.9 * s }, 0);
      },
      () => {
        superseded = true;
      },
    );
    void entry;
    await promise;
    if (!superseded && winners) {
      winners.root.scale.set(1, 1, 1);
      winners.root.position.y = baseY;
    }
  }
}

/* Re-export a few internals useful to rendering components. */
export { clampLevel5 };
export type { BuildingKind };
