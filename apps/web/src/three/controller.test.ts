import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { getTheme } from '@monopoly/themes';
import type { TradeClickAction, TradeDraftView } from '@monopoly/protocol';
import { StageController } from './controller';
import {
  CAMERA_FOV,
  DYNAMIC_AZ_RANGE,
  DYNAMIC_EL_RANGE,
  OVERVIEW_AZ,
  OVERVIEW_EL,
  DICE_SPOTS,
  FACE_NORMALS,
  READING_CARD_ASPECT,
  cameraDistanceForPose,
  readingSlotFor,
  tokenSpot,
  type CameraPose,
  type ViewportSize,
} from './geometry';
import type { ThemeArtBundle } from '../theme-art';
import type { CameraHandle } from './types';

/* ------------------------------- test doubles ------------------------------- */

/** Minimal fake canvas usable by textureFromCanvas (no DOM needed in Node). */
function fakeCanvas(width: number, height: number): HTMLCanvasElement {
  return { width, height } as unknown as HTMLCanvasElement;
}

function stubArt(): ThemeArtBundle {
  const front = fakeCanvas(1200, 1800);
  const deed = fakeCanvas(600, 900);
  return {
    themeId: 'classic',
    boardTexture: fakeCanvas(2048, 2048),
    boardTextureMobile: fakeCanvas(2048, 2048),
    cardFront: () => front,
    cardBack: () => fakeCanvas(600, 900),
    banknote: () => fakeCanvas(640, 300),
    deedCard: () => deed,
  } as ThemeArtBundle;
}

interface CameraCall {
  kind: 'moveTo' | 'snapTo' | 'cancelMove';
  pose?: CameraPose;
  durationMs?: number;
}

/** Real THREE perspective camera behind a CameraHandle, recording every call. */
class FakeCamera implements CameraHandle {
  camera = new THREE.PerspectiveCamera(CAMERA_FOV, 16 / 9, 0.1, 220);
  aspect = 16 / 9;
  calls: CameraCall[] = [];
  defer = false;
  private pending: Array<() => void> = [];

  private place(pose: CameraPose): void {
    this.camera.aspect = this.aspect;
    const dist = cameraDistanceForPose(pose, this.aspect);
    const [tx, ty, tz] = pose.target;
    const cosEl = Math.cos(pose.el);
    this.camera.position.set(
      tx + Math.sin(pose.az) * cosEl * dist,
      ty + Math.sin(pose.el) * dist,
      tz + Math.cos(pose.az) * cosEl * dist,
    );
    this.camera.lookAt(tx, ty, tz);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld(true);
  }

  snapTo(pose: CameraPose): void {
    this.calls.push({ kind: 'snapTo', pose });
    this.place(pose);
  }

  moveTo(pose: CameraPose, durationMs: number): Promise<void> {
    this.calls.push({ kind: 'moveTo', pose, durationMs });
    if (durationMs <= 0) {
      this.place(pose);
      return Promise.resolve();
    }
    if (!this.defer) {
      this.place(pose);
      return Promise.resolve();
    }
    // Deferred tween: the camera does not move until cancelled (enough to test cancellation).
    return new Promise<void>((resolve) => {
      this.pending.push(() => resolve());
    });
  }

  getDistance(): number {
    return this.camera.position.length();
  }

  zoomTo(distance: number, at: { x: number; z: number } | null, durationMs: number): Promise<void> {
    this.zooms.push({ distance, at, durationMs });
    return Promise.resolve();
  }

  zooms: Array<{ distance: number; at: { x: number; z: number } | null; durationMs: number }> = [];

  cancelMove(): void {
    this.calls.push({ kind: 'cancelMove' });
    const pending = this.pending;
    this.pending = [];
    for (const r of pending) r();
  }

  getAspect(): number {
    return this.aspect;
  }

  getView(): { position: THREE.Vector3; quaternion: THREE.Quaternion } {
    return { position: this.camera.position, quaternion: this.camera.quaternion };
  }

  presentDistance(): number {
    return 3.4;
  }

  /** Point the camera at a custom view (free camera). */
  lookFrom(position: [number, number, number], target: [number, number, number], aspect: number): void {
    this.aspect = aspect;
    this.camera.aspect = aspect;
    this.camera.position.set(position[0], position[1], position[2]);
    this.camera.lookAt(target[0], target[1], target[2]);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld(true);
  }

  viewport(vp: ViewportSize): void {
    this.aspect = vp.width / vp.height;
    this.camera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld(true);
  }

  ndcOf(point: THREE.Vector3): { x: number; y: number } {
    const p = point.clone().project(this.camera);
    return { x: p.x, y: p.y };
  }
}

function makeController(speed: 0 | 1 | 2 = 0): { controller: StageController; cam: FakeCamera; theme: ReturnType<typeof getTheme> } {
  const theme = getTheme('classic');
  const controller = new StageController(theme, stubArt());
  controller.setAnimationSpeed(speed);
  controller.setActive(true);
  const cam = new FakeCamera();
  controller.setViewport(1440, 900);
  cam.viewport({ width: 1440, height: 900 });
  controller.attachCamera(cam);
  cam.calls = [];
  return { controller, cam, theme };
}

function makeCardHandle(): { group: THREE.Group; frontMat: THREE.MeshBasicMaterial; backMat: THREE.MeshBasicMaterial; glowMat: THREE.MeshBasicMaterial; glow: THREE.Mesh } {
  return {
    group: new THREE.Group(),
    frontMat: new THREE.MeshBasicMaterial(),
    backMat: new THREE.MeshBasicMaterial(),
    glowMat: new THREE.MeshBasicMaterial(),
    glow: new THREE.Mesh(),
  };
}

function makeDeedHandle(): { group: THREE.Group; mat: THREE.MeshBasicMaterial; backMat: THREE.MeshBasicMaterial } {
  return { group: new THREE.Group(), mat: new THREE.MeshBasicMaterial(), backMat: new THREE.MeshBasicMaterial() };
}

/* ---------------------------------- tests ---------------------------------- */

describe('camera modes', () => {
  it('defaults to overview and snaps to the fitted overview on attach', () => {
    const { controller, cam } = makeController();
    expect(controller.cameraMode).toBe('overview');
    // attachCamera already snapped once (calls were cleared afterwards).
    const expected = controller.getModePose();
    expect(expected.fitted).toBe(true);
    expect(expected.az).toBeCloseTo(OVERVIEW_AZ, 9);
    expect(expected.el).toBeCloseTo(OVERVIEW_EL, 9);
    // Camera really sits on the fitted overview pose.
    const view = cam.getView();
    const d = Math.hypot(
      view.position.x - expected.target[0],
      view.position.y - expected.target[1],
      view.position.z - expected.target[2],
    );
    expect(d).toBeCloseTo(expected.dist, 4);
  });

  it('overview: focus* and resetCamera are resolved no-ops (camera never moves)', async () => {
    const { controller, cam } = makeController();
    const before = cam.getView().position.clone();
    await controller.focusSpace(24, 800);
    await controller.focusPlayer('p1', 800);
    await controller.focusDice(800);
    await controller.focusDeck('chance', 800);
    await controller.focusCenter(800);
    await controller.resetCamera(900);
    expect(cam.calls).toHaveLength(0);
    expect(cam.getView().position.distanceTo(before)).toBe(0);
  });

  it('dynamic: focus* moves in towards the action, resetCamera returns to the full board', async () => {
    const { controller, cam } = makeController(1);
    controller.setCameraMode('dynamic');
    expect(controller.cameraMode).toBe('dynamic');
    // Mode switch re-fits smoothly (~600ms) to the standard overview.
    const switchCall = cam.calls[cam.calls.length - 1]!;
    expect(switchCall.kind).toBe('moveTo');
    expect(switchCall.pose!.fitted).toBe(true);
    expect(switchCall.pose!.az).toBeCloseTo(OVERVIEW_AZ, 9);
    const standardDist = switchCall.pose!.dist;
    cam.calls = [];

    await controller.focusSpace(24);
    const focusCall = cam.calls[cam.calls.length - 1]!;
    expect(focusCall.kind).toBe('moveTo');
    expect(focusCall.durationMs).toBe(600);
    const pose = focusCall.pose!;
    expect(pose.fitted).toBe(true);
    expect(Math.abs(pose.az - OVERVIEW_AZ)).toBeLessThanOrEqual(DYNAMIC_AZ_RANGE + 1e-9);
    expect(Math.abs(pose.el - OVERVIEW_EL)).toBeLessThanOrEqual(DYNAMIC_EL_RANGE + 1e-9);
    // Si avvicina, ma resta una vista d'insieme: mai un primo piano.
    expect(pose.dist).toBeLessThan(standardDist * 0.8);
    expect(pose.dist).toBeGreaterThan(standardDist * 0.6);
    // Space 24 is on the north row: the target moves that way.
    expect(pose.target[2]).toBeLessThan(switchCall.pose!.target[2] - 1);

    cam.calls = [];
    await controller.focusDeck('chance');
    const deckPose = cam.calls[cam.calls.length - 1]!.pose!;
    expect(deckPose.fitted).toBe(true);
    expect(Math.abs(deckPose.az - OVERVIEW_AZ)).toBeLessThanOrEqual(DYNAMIC_AZ_RANGE + 1e-9);

    cam.calls = [];
    await controller.resetCamera(1200);
    const resetCall = cam.calls[cam.calls.length - 1]!;
    expect(resetCall.kind).toBe('moveTo');
    expect(resetCall.durationMs).toBe(1200);
    expect(resetCall.pose!.az).toBeCloseTo(OVERVIEW_AZ, 9);
    expect(resetCall.pose!.el).toBeCloseTo(OVERVIEW_EL, 9);
    expect(resetCall.pose!.fitted).toBe(true);
  });

  it('free: focus*/resetCamera are no-ops and preset works while staying free', async () => {
    const { controller, cam } = makeController(1);
    controller.setCameraMode('free');
    expect(controller.cameraMode).toBe('free');
    // Entering free neither moves the camera nor snaps (it only cancels any pending tween).
    expect(cam.calls.filter((c) => c.kind !== 'cancelMove')).toHaveLength(0);

    cam.calls = [];
    await controller.focusSpace(12);
    await controller.resetCamera();
    expect(cam.calls).toHaveLength(0);

    await controller.userCameraPreset('overview');
    const overviewCall = cam.calls[cam.calls.length - 1]!;
    expect(overviewCall.kind).toBe('moveTo');
    expect(overviewCall.pose!.fitted).toBe(true);
    expect(overviewCall.pose!.az).toBeCloseTo(OVERVIEW_AZ, 9);
    expect(controller.cameraMode).toBe('free');

    // Seed a token for myId and frame it.
    controller.myId = 'me';
    const root = new THREE.Group();
    root.position.set(4.8, 0.354, 2.1);
    controller.tokens = [
      { id: 'me', tokenId: 'tophat', color: '#e5484d', name: 'Me', seat: 0, space: 9, inJail: false },
    ];
    controller.tokenState = new Map(controller.tokens.map((t) => [t.id, t]));
    controller.attachToken('me', {
      root,
      body: new THREE.Group(),
      halo: new THREE.Mesh(),
      mats: [],
    });
    cam.calls = [];
    await controller.userCameraPreset('myToken');
    const tokenCall = cam.calls[cam.calls.length - 1]!;
    expect(tokenCall.kind).toBe('moveTo');
    // attachToken placed the token at its seat spot on space 9; the preset frames that spot.
    const spot = tokenSpot(9, 0, false);
    expect(tokenCall.pose!.target[0]).toBeCloseTo(spot.x, 5);
    expect(tokenCall.pose!.target[1]).toBeCloseTo(spot.y + 0.12, 5);
    expect(tokenCall.pose!.target[2]).toBeCloseTo(spot.z, 5);
    expect(tokenCall.pose!.fitted).toBeUndefined();
    // Framing the token is not a full-board overview; a resize must not re-fit it.
    expect(tokenCall.pose!.dist).toBeLessThan(10);
    expect(controller.cameraMode).toBe('free');
  });

  it('first user camera interaction switches overview → free once and notifies the handler', () => {
    const { controller } = makeController();
    const onControl = vi.fn();
    controller.setUserCameraControlHandler(onControl);
    controller.handleUserCameraControlStart();
    expect(controller.cameraMode).toBe('free');
    expect(onControl).toHaveBeenCalledTimes(1);
    // Further interactions while already free do not notify again.
    controller.handleUserCameraControlStart();
    expect(onControl).toHaveBeenCalledTimes(1);
  });

  it("setCameraMode('free') cancels a running camera tween in place", async () => {
    const { controller, cam } = makeController(1);
    cam.defer = true;
    const pending = controller.userCameraPreset('overview');
    // The tween is in flight (deferred fake camera).
    controller.setCameraMode('free');
    await pending;
    expect(cam.calls.some((c) => c.kind === 'cancelMove')).toBe(true);
    expect(controller.cameraMode).toBe('free');
  });

  it('setSceneMode never moves a free camera', async () => {
    const { controller, cam } = makeController(1);
    controller.setCameraMode('free');
    cam.calls = [];
    controller.setSceneMode('lobby');
    controller.setSceneMode('playing');
    controller.setSceneMode('gameover');
    expect(cam.calls).toHaveLength(0);
  });
});

describe('reading slot (card / deed)', () => {
  it('openDeed shows the contract persistently in the slot; closeDeed hides it', async () => {
    const { controller, cam } = makeController();
    const deed = makeDeedHandle();
    controller.attachDeed(deed);
    await controller.openDeed(5);
    expect(controller.isDeedShown()).toBe(true);
    expect(deed.group.visible).toBe(true);
    expect(deed.mat.map).toBeTruthy();

    // The deed group lands exactly on the reading slot for the current viewport.
    expect(controller.applyReadingSlot(deed.group, controller.deedState)).toBe(true);
    deed.group.updateMatrixWorld(true);
    const center = cam.ndcOf(new THREE.Vector3(0, 0, 0).applyMatrix4(deed.group.matrixWorld));
    const slot = readingSlotFor({ width: 1440, height: 900 });
    expect(center.x).toBeCloseTo(slot.ndcX, 5);
    expect(center.y).toBeCloseTo(slot.ndcY, 5);

    // Deed stays open (nothing dismisses it automatically).
    await controller.openDeed(6);
    expect(controller.isDeedShown()).toBe(true);

    await controller.closeDeed();
    expect(controller.isDeedShown()).toBe(false);
    expect(deed.group.visible).toBe(false);
    // Idempotent close.
    await controller.closeDeed();
    expect(controller.isDeedShown()).toBe(false);
  });

  it('il contratto comprato scivola di lato dal centro e non riappare; se era chiuso entra dal bordo', async () => {
    for (const open of [true, false]) {
      const { controller } = makeController(1);
      controller.attachDeed(makeDeedHandle());
      if (open) await controller.openDeed(5);
      const st = controller.deedState;
      let done = false;
      const seen: Array<{ side: number; alpha: number; stamp: number }> = [];
      const shown = controller.showDeed(5, 'p1').then(() => void (done = true));
      seen.push({ ...st });
      while (!done) {
        await new Promise((r) => setTimeout(r, 25));
        if (!done) seen.push({ ...st });
      }
      await shown;
      expect(seen[0]!.alpha).toBe(open ? 1 : 0);
      expect(seen[0]!.side).toBe(open ? 0 : 1.3);
      // arrivato di lato non torna più verso il centro
      const at = seen.findIndex((x) => x.side >= 0.999);
      expect(seen.slice(at).every((x) => x.side >= 0.999)).toBe(true);
      if (!open) expect(seen.every((x) => x.side >= 0.999)).toBe(true);
      expect(Math.max(...seen.map((x) => x.stamp))).toBeGreaterThanOrEqual(1);
      expect(controller.isDeedShown()).toBe(false);
      expect(st).toMatchObject({ pop: 1, alpha: 1, rise: 0, side: 0, stamp: 0 });
    }
  });

  it('il timbro sa se il contratto l’ho comprato io o un altro', async () => {
    const { controller } = makeController();
    controller.attachDeed(makeDeedHandle());
    controller.setMyId('p1');
    await controller.showDeed(5, 'p1');
    expect(controller.deedBuyer?.mine).toBe(true);
    await controller.showDeed(5, 'p2');
    expect(controller.deedBuyer?.mine).toBe(false);
  });

  it('presentCard and openDeed are mutually exclusive in the slot', async () => {
    const { controller, theme } = makeController();
    const card = makeCardHandle();
    const deed = makeDeedHandle();
    controller.attachCard(card);
    controller.attachDeed(deed);
    const cardId = theme.cards.chance[0]!.id;

    await controller.presentCard('chance', true, cardId);
    expect(controller.cardPhase).toBe('shown');
    expect(card.group.visible).toBe(true);
    expect(card.frontMat.map).toBeTruthy();
    expect(controller.isDeedShown()).toBe(false);

    // Opening a deed hides the event card instantly.
    await controller.openDeed(12);
    expect(controller.isDeedShown()).toBe(true);
    expect(deed.group.visible).toBe(true);
    expect(controller.cardPhase).toBe('hidden');
    expect(card.group.visible).toBe(false);

    // Presenting a card hides the deed instantly.
    await controller.presentCard('community', false, null);
    expect(controller.cardPhase).toBe('shown');
    expect(card.group.visible).toBe(true);
    expect(controller.isDeedShown()).toBe(false);
    expect(deed.group.visible).toBe(false);

    await controller.dismissCard();
    expect(controller.cardPhase).toBe('hidden');
    expect(card.group.visible).toBe(false);

    // showDeed (short zoom) uses the same slot and can be closed by openDeed/closeDeed.
    await controller.openDeed(3);
    expect(controller.isDeedShown()).toBe(true);
    await controller.presentCard('chance', false, null);
    expect(controller.isDeedShown()).toBe(false);
  });

  it('places the reading card in the safe-area slot and repositions it on resize', async () => {
    const { controller, cam } = makeController();
    const card = makeCardHandle();
    controller.attachCard(card);
    await controller.presentCard('chance', true, getTheme('classic').cards.chance[0]!.id);

    const measure = (vp: ViewportSize) => {
      controller.applyReadingSlot(card.group);
      card.group.updateMatrixWorld(true);
      const slot = readingSlotFor(vp);
      // Plane geometry is 2:3 with height 1.8 (half extents 0.6 × 0.9).
      const corners = [
        [-0.6, 0.9],
        [0.6, 0.9],
        [-0.6, -0.9],
        [0.6, -0.9],
      ].map(([x, y]) => cam.ndcOf(new THREE.Vector3(x!, y!, 0).applyMatrix4(card.group.matrixWorld)));
      const xs = corners.map((c) => c.x);
      const ys = corners.map((c) => c.y);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      return {
        slot,
        centerX: ((minX + maxX) / 2) * 0.5 + 0.5,
        centerY: (1 - (minY + maxY) / 2) * 0.5,
        widthPx: ((maxX - minX) / 2) * vp.width,
        heightPx: ((maxY - minY) / 2) * vp.height,
      };
    };

    // Desktop 1440×900
    let m = measure({ width: 1440, height: 900 });
    expect(m.centerX).toBeCloseTo(0.5, 4);
    expect(m.widthPx).toBeCloseTo(m.slot.widthPx, 1);
    expect(m.heightPx).toBeCloseTo(m.slot.heightPx, 1);
    expect(m.heightPx / 900).toBeGreaterThan(0.6);
    expect(m.heightPx / 900).toBeLessThanOrEqual(0.7);

    // Resize to mobile 390×844 while the card is open: slot re-fits to ~80% of the width.
    controller.setViewport(390, 844);
    cam.viewport({ width: 390, height: 844 });
    m = measure({ width: 390, height: 844 });
    expect(m.centerX).toBeCloseTo(0.5, 4);
    expect(m.widthPx / 390).toBeCloseTo(0.8, 2);
    expect(m.widthPx).toBeCloseTo(m.slot.widthPx, 1);
    expect(m.heightPx).toBeCloseTo(m.slot.heightPx, 1);
  });

  it('in free mode the reading slot follows the current camera view', async () => {
    const { controller, cam } = makeController();
    const deed = makeDeedHandle();
    controller.attachDeed(deed);
    await controller.openDeed(20);

    // Free camera moved far from the overview, looking somewhere else entirely.
    controller.setCameraMode('free');
    cam.lookFrom([-14, 9, -11], [2, 0.5, -3], 16 / 9);
    controller.applyReadingSlot(deed.group, controller.deedState);
    deed.group.updateMatrixWorld(true);
    const slot = readingSlotFor({ width: 1440, height: 900 });
    const center = cam.ndcOf(new THREE.Vector3(0, 0, 0).applyMatrix4(deed.group.matrixWorld));
    expect(center.x).toBeCloseTo(slot.ndcX, 5);
    expect(center.y).toBeCloseTo(slot.ndcY, 5);
    // Facing the current camera: local +Z aligns with the camera +Z (billboard normal towards camera).
    const q = new THREE.Quaternion();
    deed.group.getWorldQuaternion(q);
    const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const camBack = new THREE.Vector3(0, 0, 1).applyQuaternion(cam.camera.quaternion);
    expect(normal.dot(camBack)).toBeCloseTo(1, 5);
    // And the card is in front of the camera at the slot distance.
    const camFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.camera.quaternion);
    const toCard = deed.group.position.clone().sub(cam.camera.position);
    expect(toCard.dot(camFwd)).toBeGreaterThan(slot.distance - 0.01);
  });
});

describe('trade desk wiring (StageApi)', () => {
  it('stores selected trade, draft and click handler; notifies subscribers on setters', () => {
    const { controller } = makeController();
    const listener = vi.fn();
    const unsubscribe = controller.subscribe(listener);
    const v0 = controller.getVersion();

    controller.setSelectedTrade('t-1');
    expect(controller.selectedTradeId).toBe('t-1');
    expect(controller.getVersion()).toBe(v0 + 1);
    expect(listener).toHaveBeenCalledTimes(1);

    const draft: TradeDraftView = {
      myId: 'me',
      targetId: 'other',
      givePropertyIds: [1, 3],
      receivePropertyIds: [5],
      giveCash: 100,
      receiveCash: 0,
      giveJailCards: 0,
      receiveJailCards: 1,
    };
    controller.setTradeDraft(draft);
    expect(controller.tradeDraft).toEqual(draft);
    expect(controller.getVersion()).toBe(v0 + 2);
    expect(listener).toHaveBeenCalledTimes(2);
    // Defensive copy: mutating the input does not change controller state.
    draft.givePropertyIds.push(99);
    expect(controller.tradeDraft!.givePropertyIds).toEqual([1, 3]);

    controller.setSelectedTrade(null);
    controller.setTradeDraft(null);
    expect(controller.selectedTradeId).toBeNull();
    expect(controller.tradeDraft).toBeNull();

    const handler = vi.fn<(a: TradeClickAction) => void>();
    controller.setTradeClickHandler(handler);
    expect(controller.tradeClickHandler).toBe(handler);
    controller.tradeClickHandler!({ type: 'toggleProperty', side: 'give', spaceIndex: 3 });
    expect(handler).toHaveBeenCalledWith({ type: 'toggleProperty', side: 'give', spaceIndex: 3 });
    controller.setTradeClickHandler(null);
    expect(controller.tradeClickHandler).toBeNull();

    controller.setMyId('player-7');
    expect(controller.getMyId()).toBe('player-7');
    unsubscribe();
  });
});

describe('reading slot card aspect', () => {
  it('uses the 2:3 card aspect shared with the 3D plane geometry', () => {
    const slot = readingSlotFor({ width: 1440, height: 900 });
    expect(slot.widthPx / slot.heightPx).toBeCloseTo(READING_CARD_ASPECT, 6);
  });
});

describe('dadi in mano e lancio', () => {
  const setup = (speed: 0 | 1 | 2) => {
    const { controller, cam } = makeController(speed);
    const handle = (): { root: THREE.Group; die: THREE.Mesh } => ({ root: new THREE.Group(), die: new THREE.Mesh() });
    const dice: [ReturnType<typeof handle>, ReturnType<typeof handle>] = [handle(), handle()];
    controller.attachDice(dice);
    return { controller, cam, dice };
  };
  const topValue = (die: THREE.Mesh): number => {
    let best = 1;
    let y = -2;
    for (const [v, n] of Object.entries(FACE_NORMALS)) {
      const up = new THREE.Vector3(n[0], n[1], n[2]).applyQuaternion(die.quaternion).y;
      if (up > y) {
        y = up;
        best = Number(v);
      }
    }
    expect(y).toBeGreaterThan(0.999);
    return best;
  };
  const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

  it('tenendo premuto salgono davanti alla camera; annullando tornano dov’erano', async () => {
    const { controller, cam, dice } = setup(1);
    const rest = dice.map((d) => d.root.position.clone());
    const sounds: string[] = [];
    controller.setDiceSoundHandler((k) => sounds.push(k));
    controller.shakeDice(true);
    await wait(450);
    for (const d of dice) {
      expect(d.root.position.distanceTo(cam.getView().position)).toBeLessThan(7);
      const ndc = cam.ndcOf(d.root.position);
      expect(Math.abs(ndc.x)).toBeLessThan(0.6);
      expect(ndc.y).toBeGreaterThan(-0.75);
    }
    expect(sounds).toContain('shake');
    controller.shakeDice(false);
    await wait(450);
    dice.forEach((d, i) => expect(d.root.position.distanceTo(rest[i]!)).toBeLessThan(1e-6));
  });

  it('il lancio parte dai dadi che si stanno agitando e finisce sui valori del server', async () => {
    const { controller, dice } = setup(2);
    const sounds: string[] = [];
    controller.setDiceSoundHandler((k) => sounds.push(k));
    controller.shakeDice(true);
    await controller.rollDice([5, 2], 'p1');
    expect(dice.map((d) => topValue(d.die))).toEqual([5, 2]);
    dice.forEach((d) => expect(d.root.position.y).toBeCloseTo(DICE_SPOTS[0].y, 6));
    expect(sounds.at(-1)).toBe('land');
    await controller.rollDice([6, 6], 'p1', { inJail: true });
    expect(dice.map((d) => topValue(d.die))).toEqual([6, 6]);
  });

  it('il primo piano è solo di chi tira: gli altri vedono i dadi agitarsi sul tabellone', async () => {
    for (const [roller, close] of [['me', true], ['altro', false]] as const) {
      const { controller, cam, dice } = setup(1);
      controller.setMyId('me');
      const done = controller.rollDice([3, 4], roller);
      await wait(600);
      for (const d of dice) {
        if (close) {
          expect(d.root.position.distanceTo(cam.getView().position)).toBeLessThan(7);
        } else {
          expect(d.root.position.distanceTo(cam.getView().position)).toBeGreaterThan(10);
          expect(d.root.position.y).toBeLessThan(DICE_SPOTS[0].y + 2);
          expect(Math.hypot(d.root.position.x, d.root.position.z)).toBeLessThan(9);
        }
      }
      await done;
      expect(dice.map((d) => topValue(d.die))).toEqual([3, 4]);
    }
  });

  it('senza animazioni il risultato è immediato e la pressione non sposta nulla', async () => {
    const { controller, dice } = setup(0);
    const before = dice[0].root.position.clone();
    controller.shakeDice(true);
    expect(dice[0].root.position.equals(before)).toBe(true);
    await controller.rollDice([1, 4], 'p1');
    expect(dice.map((d) => topValue(d.die))).toEqual([1, 4]);
  });
});

describe('zoom manuale', () => {
  it('tasti e doppio tocco passano alla camera libera; da vicino il doppio tocco torna alla panoramica', () => {
    const { controller, cam } = makeController(0);
    const modes: string[] = [];
    controller.setUserCameraControlHandler((m) => modes.push(m));
    controller.zoomCamera(0.8);
    expect(controller.cameraMode).toBe('free');
    expect(cam.zooms).toHaveLength(1);
    controller.toggleZoomAt({ x: 3, z: -2 });
    expect(cam.zooms[1]!.at).toEqual({ x: 3, z: -2 });
    expect(cam.zooms[1]!.distance).toBeLessThan(controller.getOverviewDistance() * 0.5);
    cam.lookFrom([3, 9, 4], [3, 0, -2], 1.6);
    controller.toggleZoomAt({ x: 3, z: -2 });
    expect(controller.cameraMode).toBe('overview');
    expect(modes).toEqual(['free', 'overview']);
  });
});
