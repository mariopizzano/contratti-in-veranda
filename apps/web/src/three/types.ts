import type {
  AnimationSpeed,
  CameraMode,
  GameView,
  PlayerId,
  Theme,
  TokenId,
} from '@monopoly/protocol';
import type * as THREE from 'three';
import type { CameraPose, BuildingKind } from './geometry';
import type { QualityChoice } from './quality';

/** Props accepted by the exported <Stage /> component. Only theme/game/myId are required. */
export interface StageProps {
  theme: Theme;
  game: GameView | null;
  myId: string;
  /** Optional controlled settings (the store may pass them); the StageApi setters override them at runtime. */
  quality?: QualityChoice;
  cameraMode?: CameraMode;
  animSpeed?: AnimationSpeed;
  reducedMotion?: boolean;
  /**
   * Called once when the user first grabs the camera (drag/pinch/wheel) while it is still managed
   * by the stage ('overview' / 'dynamic'): the store switches to 'free' so the camera becomes free
   * without jumping. Never called while already in 'free'.
   */
  onUserCameraControl?: (mode: 'free' | 'overview') => void;
  /** A tile was clicked/tapped (null = click on the board centre: close the quick card). */
  onSpaceSelect?: (space: number | null) => void;
  /** Tile highlighted because its quick card is open. */
  selectedSpace?: number | null;
  /** Dark surroundings (the board itself never changes). */
  dark?: boolean;
}

/** Imperative visual state of one token (survives React re-renders, mutated by the controller). */
export interface TokenVisualState {
  id: PlayerId;
  tokenId: TokenId;
  color: string;
  name: string;
  seat: number;
  /** Logical board space 0..39 (10 when inJail). */
  space: number;
  inJail: boolean;
}

export interface TokenHandle {
  root: THREE.Group;
  body: THREE.Group;
  /** Modello sopra il piedistallo: imbardata, beccheggio e rollio di marcia. */
  model?: THREE.Group;
  halo: THREE.Mesh;
  /** Materials faded out by vanishToken(). */
  mats: THREE.Material[];
}

export interface BuildingHandle {
  group: THREE.Group;
  x: number;
  y: number;
  z: number;
  rotY: number;
}

export interface DiceHandle {
  root: THREE.Group;
  die: THREE.Mesh;
}

export interface DeckHandle {
  top: THREE.Group;
  restY: number;
}

export interface CardHandle {
  group: THREE.Group;
  frontMat: THREE.MeshBasicMaterial;
  backMat: THREE.MeshBasicMaterial;
  glowMat: THREE.MeshBasicMaterial;
  glow: THREE.Mesh;
}

export interface DeedHandle {
  group: THREE.Group;
  mat: THREE.MeshBasicMaterial;
  backMat: THREE.MeshBasicMaterial;
}

/** Stato del contratto davanti alla camera, animato dal controller e applicato a ogni frame. */
export interface DeedState {
  /** Moltiplicatore di scala. */
  pop: number;
  alpha: number;
  /** Scostamento lungo l'alto della camera (unità del mondo). */
  rise: number;
  /** 0 = al centro per leggerlo, 1 = piccolo di lato, oltre 1 = verso fuori schermo. */
  side: number;
  /** Timbro "Acquistato!": 0 = assente, 1 = impresso. */
  stamp: number;
}

/** Chi ha comprato il contratto mostrato: il timbro lo dice a tutti. */
export interface DeedBuyer {
  mine: boolean;
  name: string;
  color: string;
}

export interface MoneyNoteHandle {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
}

export interface EffectsHandle {
  dust(position: [number, number, number], count: number): void;
  confetti(position: [number, number, number], count: number, power?: number): void;
  /** Anello che si allarga sul tabellone (costruzioni). */
  shockwave?(position: [number, number, number], radius: number): void;
  /** Cifra che sale sopra una pedina; tempi in secondi. */
  amount?(at: { x: number; y: number; z: number }, text: string, gain: boolean, delay: number, duration: number): void;
  clear(): void;
}

export interface CelebrateLightHandle {
  light: THREE.PointLight;
}

export interface JailHandle {
  setActive(active: boolean): void;
}

export interface CameraView {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
}

export interface CameraHandle {
  /** Animate to pose; durationMs is already scaled by animation speed (0 = snap). */
  moveTo(pose: CameraPose, durationMs: number): Promise<void>;
  snapTo(pose: CameraPose): void;
  /** Abort a running camera tween (resolves its promise) keeping the camera where it is. */
  cancelMove(): void;
  getAspect(): number;
  getView(): CameraView;
  /** Distanza attuale dal punto guardato. */
  getDistance(): number;
  /** Porta la camera a una distanza (entro i limiti), centrando un punto del tabellone se indicato. */
  zoomTo(distance: number, at: { x: number; z: number } | null, durationMs: number): Promise<void>;
  /** Distance from the camera at which a presented card fits nicely on screen. */
  presentDistance(): number;
}

export type CardPhase = 'hidden' | 'flyingIn' | 'shown' | 'flyingOut';

export type SceneMode = 'lobby' | 'playing' | 'gameover';

export interface AnimEntry {
  kill(): void;
}

export const TOKEN_LABELS: Record<TokenId, string> = {
  tophat: 'Cappello a cilindro',
  car: 'Auto',
  dog: 'Cane',
  ship: 'Nave',
  boot: 'Stivale',
  thimble: 'Ditale',
  iron: 'Ferro da stiro',
  wheelbarrow: 'Carriola',
};

export const COLOR_GROUP_FALLBACK: Record<string, string> = {
  brown: '#7b4a2d',
  lightblue: '#8fc7e8',
  pink: '#d64f8b',
  orange: '#e8862a',
  red: '#d23b34',
  yellow: '#e8c22e',
  green: '#2e8b57',
  darkblue: '#2a4b9b',
};

export type { CameraPose, BuildingKind };
