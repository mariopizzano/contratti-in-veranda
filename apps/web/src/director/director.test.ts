import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  GameEvent,
  GameView,
  PlayerState,
  PresentationCallbacks,
  StageApi,
  Theme,
  ThemeSpace,
} from '@monopoly/protocol';
import { DEFAULT_ROOM_OPTIONS } from '@monopoly/protocol';
import { setStage } from '../stageBridge';
import { createDirector, humanizeEvent } from './index';

/* -------------------------------------------------------------------------- */
/*                                  Fixtures                                  */
/* -------------------------------------------------------------------------- */

type CallName =
  | 'sync'
  | 'nudgeToken'
  | 'setQuality'
  | 'setCameraMode'
  | 'setAnimationSpeed'
  | 'setSceneMode'
  | 'focusSpace'
  | 'focusPlayer'
  | 'focusDice'
  | 'focusDeck'
  | 'focusCenter'
  | 'resetCamera'
  | 'rollDice'
  | 'moveToken'
  | 'teleportToken'
  | 'vanishToken'
  | 'dropBuilding'
  | 'removeBuilding'
  | 'presentCard'
  | 'dismissCard'
  | 'flyMoney'
  | 'showDeed'
  | 'celebrate'
  | 'openDeed'
  | 'closeDeed'
  | 'userCameraPreset'
  | 'setSelectedTrade'
  | 'setTradeDraft'
  | 'setTradeClickHandler';

interface RecordedCall {
  name: CallName;
  args: unknown[];
}

interface FakeStage {
  api: StageApi;
  calls: RecordedCall[];
  hooks: Partial<Record<CallName, () => Promise<void>>>;
}

function createFakeStage(): FakeStage {
  const calls: RecordedCall[] = [];
  const hooks: Partial<Record<CallName, () => Promise<void>>> = {};
  const rec = (name: CallName, args: unknown[]) => {
    calls.push({ name, args });
  };
  const runHook = async (name: CallName) => {
    const hook = hooks[name];
    if (hook) await hook();
  };

  const api: StageApi = {
    sync(game) {
      rec('sync', [game]);
    },
    setQuality(quality) {
      rec('setQuality', [quality]);
    },
    setCameraMode(mode) {
      rec('setCameraMode', [mode]);
    },
    setAnimationSpeed(speed) {
      rec('setAnimationSpeed', [speed]);
    },
    nudgeToken(playerId, kind) {
      rec('nudgeToken', [playerId, kind]);
    },
    setSceneMode(mode) {
      rec('setSceneMode', [mode]);
    },
    async focusSpace(spaceIndex, durationMs) {
      rec('focusSpace', [spaceIndex, durationMs]);
      await runHook('focusSpace');
    },
    async focusPlayer(playerId, durationMs) {
      rec('focusPlayer', [playerId, durationMs]);
      await runHook('focusPlayer');
    },
    async focusDice(durationMs) {
      rec('focusDice', [durationMs]);
      await runHook('focusDice');
    },
    async focusDeck(deck, durationMs) {
      rec('focusDeck', [deck, durationMs]);
      await runHook('focusDeck');
    },
    async focusCenter(durationMs) {
      rec('focusCenter', [durationMs]);
      await runHook('focusCenter');
    },
    async resetCamera(durationMs) {
      rec('resetCamera', [durationMs]);
      await runHook('resetCamera');
    },
    shakeDice() {},
    zoomCamera() {},
    setDiceSoundHandler() {},
    async rollDice(dice, playerId, opts) {
      rec('rollDice', [dice, playerId, opts]);
      await runHook('rollDice');
    },
    async moveToken(playerId, path, opts) {
      rec('moveToken', [playerId, path, opts]);
      await runHook('moveToken');
    },
    async teleportToken(playerId, to, opts) {
      rec('teleportToken', [playerId, to, opts]);
      await runHook('teleportToken');
    },
    async vanishToken(playerId) {
      rec('vanishToken', [playerId]);
      await runHook('vanishToken');
    },
    async dropBuilding(spaceIndex, level) {
      rec('dropBuilding', [spaceIndex, level]);
      await runHook('dropBuilding');
    },
    async removeBuilding(spaceIndex, newLevel) {
      rec('removeBuilding', [spaceIndex, newLevel]);
      await runHook('removeBuilding');
    },
    async presentCard(deck, faceUp, cardId) {
      rec('presentCard', [deck, faceUp, cardId]);
      await runHook('presentCard');
    },
    async dismissCard() {
      rec('dismissCard', []);
      await runHook('dismissCard');
    },
    async flyMoney(from, to, amount) {
      rec('flyMoney', [from, to, amount]);
      await runHook('flyMoney');
    },
    async showDeed(spaceIndex, playerId) {
      rec('showDeed', [spaceIndex, playerId]);
      await runHook('showDeed');
    },
    async celebrate(winnerId) {
      rec('celebrate', [winnerId]);
      await runHook('celebrate');
    },
    async openDeed(spaceIndex) {
      rec('openDeed', [spaceIndex]);
      await runHook('openDeed');
    },
    async closeDeed() {
      rec('closeDeed', []);
      await runHook('closeDeed');
    },
    async userCameraPreset(preset) {
      rec('userCameraPreset', [preset]);
      await runHook('userCameraPreset');
    },
    setSelectedTrade(tradeId) {
      rec('setSelectedTrade', [tradeId]);
    },
    setTradeDraft(draft) {
      rec('setTradeDraft', [draft]);
    },
    setTradeClickHandler(handler) {
      rec('setTradeClickHandler', [handler]);
    },
  };

  return { api, calls, hooks };
}

const CONFIG_CALLS = new Set<CallName>(['setAnimationSpeed', 'setCameraMode']);

/** Chiamate "di regia", esclusi i setter di configurazione iniziali. */
function animCalls(stage: FakeStage): RecordedCall[] {
  return stage.calls.filter((c) => !CONFIG_CALLS.has(c.name));
}

function animNames(stage: FakeStage): CallName[] {
  return animCalls(stage).map((c) => c.name);
}

function lastArg(stage: FakeStage, name: CallName): unknown {
  const found = stage.calls.filter((c) => c.name === name);
  return found.length ? found[found.length - 1].args[0] : undefined;
}

const SPACE_NAMES: Record<number, string> = {
  0: 'VIA!',
  1: 'Vicolo Corto',
  3: 'Viale dei Giardini',
  5: 'Stazione Sud',
  7: 'Probabilità',
  10: 'In prigione!',
  12: 'Società Elettrica',
  20: 'Parcheggio gratuito',
  22: 'Imprevisti',
  30: 'Vai in prigione!',
  38: 'Passeggio del Lungomare',
};

function makeTheme(): Theme {
  const spaces: ThemeSpace[] = Array.from({ length: 40 }, (_, index) => {
    const name = SPACE_NAMES[index] ?? `Casella ${index}`;
    if (index === 0) return { index, type: 'go', name };
    if (index === 5) return { index, type: 'station', name };
    if (index === 7) return { index, type: 'chance', name, deck: 'chance' };
    if (index === 10) return { index, type: 'jail', name };
    if (index === 20) return { index, type: 'free', name };
    if (index === 22) return { index, type: 'community', name, deck: 'community' };
    if (index === 30) return { index, type: 'gotojail', name };
    return { index, type: 'street', name };
  });

  return {
    id: 'classic',
    name: 'Tema di test',
    spaces,
    cards: { chance: [], community: [] },
    groups: {} as Theme['groups'],
    tokens: [],
    banknotes: [],
    labels: {
      currency: '€',
      go: 'VIA!',
      jail: 'In prigione!',
      justVisiting: 'In visita',
      freeParking: 'Parcheggio gratuito',
      goToJail: 'Vai in prigione!',
      chance: 'Probabilità',
      communityChest: 'Imprevisti',
      incomeTax: 'Tassa patrimoniale',
      luxuryTax: 'Tassa di lusso',
      station: 'Stazione',
      utility: 'Società',
      salary: 'Stipendio',
    },
    art: {
      palette: { board: '#000', tile: '#fff', ink: '#000', accent: '#f00', ribbon: '#f00' },
      centerTitle: 'TEST',
      cardBackMark: 'TEST',
      disclaimer: 'test',
    },
  };
}

function makePlayers(): PlayerState[] {
  return [
    {
      id: 'p1',
      name: 'Alice',
      tokenId: 'tophat',
      color: '#e5484d',
      seat: 0,
      cash: 1500,
      position: 0,
      inJail: false,
      jailTurns: 0,
      jailCards: { chance: 0, community: 0 },
      bankrupt: false,
    },
    {
      id: 'p2',
      name: 'Bob',
      tokenId: 'car',
      color: '#3e8ef7',
      seat: 1,
      cash: 1500,
      position: 0,
      inJail: false,
      jailTurns: 0,
      jailCards: { chance: 0, community: 0 },
      bankrupt: false,
    },
  ];
}

function makeView(overrides: Partial<GameView> = {}): GameView {
  return {
    gameId: 'game-1',
    themeId: 'classic',
    options: { ...DEFAULT_ROOM_OPTIONS },
    players: makePlayers(),
    properties: {},
    phase: 'awaiting_roll',
    activePlayerId: 'p1',
    turnNumber: 1,
    doublesCount: 0,
    lastRoll: null,
    rollAgain: false,
    pendingPurchase: null,
    auction: null,
    pendingCard: null,
    debt: null,
    trades: [],
    pot: 0,
    buildings: { houses: 32, hotels: 12 },
    winnerId: null,
    seq: 0,
    ...overrides,
  };
}

function makeDirector(stage: FakeStage, overrides: Record<string, unknown> = {}) {
  setStage(stage.api);
  return createDirector({
    speed: 1,
    reducedMotion: false,
    muted: true,
    cameraMode: 'overview',
    ...overrides,
  });
}

interface CallbackLogEntry {
  name: string;
  detail?: unknown;
  /** Numero di chiamate registrate sullo stage quando il callback è scattato. */
  calls: number;
}

function makeCallbacks(stage: FakeStage, log: CallbackLogEntry[]): PresentationCallbacks {
  const push = (name: string, detail?: unknown) => {
    log.push({ name, detail, calls: stage.calls.length });
  };
  return {
    onBusy: () => push('busy'),
    onEventPresented: (event) => push(`presented:${event.type}`, event),
    onRollSettled: (event) => push(`roll:${event.type}`, event),
    onModalReady: (modal, seq) => push(`modal:${modal}`, seq),
    onIdle: (seq) => push('idle', seq),
  };
}

function callIndex(stage: FakeStage, name: CallName): number {
  return stage.calls.findIndex((c) => c.name === name);
}

const diceEvent: GameEvent = {
  seq: 1,
  type: 'DiceRolled',
  playerId: 'p1',
  dice: [2, 3],
  total: 5,
  doubles: false,
  inJail: false,
};

const moveEvent: GameEvent = {
  seq: 2,
  type: 'TokenMoved',
  playerId: 'p1',
  from: 0,
  to: 5,
  path: [1, 2, 3, 4, 5],
  passedGo: false,
  salary: 0,
  reason: 'dice',
};

const rentEvent: GameEvent = {
  seq: 3,
  type: 'RentCharged',
  payerId: 'p1',
  ownerId: 'p2',
  spaceIndex: 5,
  amount: 25,
  fullGroup: false,
};

const moneyEvent: GameEvent = {
  seq: 4,
  type: 'MoneyTransferred',
  from: 'p1',
  to: 'p2',
  amount: 25,
  reason: 'rent',
  spaceIndex: 5,
};

afterEach(() => {
  setStage(null);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/* -------------------------------------------------------------------------- */
/*                                  Director                                  */
/* -------------------------------------------------------------------------- */

describe('director: ordine e mappatura eventi', () => {
  it('GameStarted (non-reset): scene mode playing, sync e resetCamera', async () => {
    const stage = createFakeStage();
    const director = makeDirector(stage);
    const view = makeView({ seq: 2 });
    const started: GameEvent = {
      seq: 1,
      type: 'GameStarted',
      playerIds: ['p1', 'p2'],
      startingPlayerId: 'p1',
      themeId: 'classic',
      options: { ...DEFAULT_ROOM_OPTIONS },
    };

    director.handleUpdate({ game: view, events: [started], reset: false });
    await director.whenIdle();

    const calls = animCalls(stage);
    expect(calls.map((c) => c.name)).toEqual(['setSceneMode', 'sync', 'resetCamera']);
    expect(calls[0].args).toEqual(['playing']);
    expect(calls[1].args[0]).toBe(view);
  });

  it('DiceRolled -> TokenMoved -> MoneyTransferred in ordine', async () => {
    const stage = createFakeStage();
    const director = makeDirector(stage);
    const view = makeView({ seq: 4 });

    director.handleUpdate({ game: view, events: [diceEvent, moveEvent, moneyEvent], reset: false });
    expect(director.isIdle()).toBe(false);
    await director.whenIdle();

    expect(director.isIdle()).toBe(true);
    const calls = animCalls(stage);
    expect(calls.map((c) => c.name)).toEqual(['focusDice', 'rollDice', 'moveToken', 'flyMoney']);
    expect(calls[1].args).toEqual([[2, 3], 'p1', { inJail: false }]);
    expect(calls[2].args).toEqual(['p1', [1, 2, 3, 4, 5], { salary: 0, reason: 'dice' }]);
    expect(calls[3].args).toEqual(['p1', 'p2', 25]);
  });

  it('TokenMoved con stipendio: moveToken poi flyMoney(bank -> player)', async () => {
    const stage = createFakeStage();
    const director = makeDirector(stage);
    const moved: GameEvent = {
      seq: 1,
      type: 'TokenMoved',
      playerId: 'p1',
      from: 38,
      to: 3,
      path: [39, 0, 1, 2, 3],
      passedGo: true,
      salary: 200,
      reason: 'dice',
    };

    director.handleUpdate({ game: makeView(), events: [moved], reset: false });
    await director.whenIdle();

    const calls = animCalls(stage);
    expect(calls.map((c) => c.name)).toEqual(['moveToken', 'flyMoney']);
    expect(calls[0].args).toEqual(['p1', [39, 0, 1, 2, 3], { salary: 200, reason: 'dice' }]);
    expect(calls[1].args).toEqual(['bank', 'p1', 200]);
  });

  it('TokenMoved con path vuoto non produce chiamate', async () => {
    const stage = createFakeStage();
    const director = makeDirector(stage);
    const emptyMove: GameEvent = { ...moveEvent, seq: 1, path: [], from: 5, to: 5 };

    director.handleUpdate({ game: makeView(), events: [emptyMove], reset: false });
    await director.whenIdle();

    expect(animCalls(stage)).toEqual([]);
  });

  it('TokenMoved da carta: percorso lungo teletrasporta, percorso corto cammina con focus sulla destinazione', async () => {
    const stage = createFakeStage();
    const director = makeDirector(stage);

    const longPath = Array.from({ length: 13 }, (_, i) => i + 1);
    const longCard: GameEvent = {
      seq: 1,
      type: 'TokenMoved',
      playerId: 'p1',
      from: 14,
      to: 27,
      path: longPath,
      passedGo: false,
      salary: 0,
      reason: 'card',
    };
    director.handleUpdate({ game: makeView(), events: [longCard], reset: false });
    await director.whenIdle();

    let calls = animCalls(stage);
    expect(calls.map((c) => c.name)).toEqual(['focusSpace', 'teleportToken']);
    expect(calls[0].args[0]).toBe(27);
    expect(calls[1].args).toEqual(['p1', 27, { reason: 'card' }]);

    stage.calls.length = 0;
    const shortCard: GameEvent = {
      seq: 2,
      type: 'TokenMoved',
      playerId: 'p1',
      from: 14,
      to: 17,
      path: [15, 16, 17],
      passedGo: false,
      salary: 0,
      reason: 'card',
    };
    director.handleUpdate({ game: makeView(), events: [shortCard], reset: false });
    await director.whenIdle();

    calls = animCalls(stage);
    expect(calls.map((c) => c.name)).toEqual(['focusSpace', 'moveToken']);
    expect(calls[0].args[0]).toBe(17);
    expect(calls[1].args).toEqual(['p1', [15, 16, 17], { salary: 0, reason: 'card' }]);
  });

  it('Jailed: focusPlayer poi teleportToken in prigione', async () => {
    const stage = createFakeStage();
    const director = makeDirector(stage);
    const jailed: GameEvent = { seq: 1, type: 'Jailed', playerId: 'p1', reason: 'goto' };

    director.handleUpdate({ game: makeView(), events: [jailed], reset: false });
    await director.whenIdle();

    const calls = animCalls(stage);
    expect(calls.map((c) => c.name)).toEqual(['focusPlayer', 'teleportToken']);
    expect(calls[0].args[0]).toBe('p1');
    expect(calls[1].args).toEqual(['p1', 10, { reason: 'goToJail' }]);
  });

  it('BuildingBuilt: focusSpace poi dropBuilding', async () => {
    const stage = createFakeStage();
    const director = makeDirector(stage);
    const built: GameEvent = {
      seq: 1,
      type: 'BuildingBuilt',
      playerId: 'p1',
      spaceIndex: 1,
      level: 5,
    };

    director.handleUpdate({ game: makeView(), events: [built], reset: false });
    await director.whenIdle();

    const calls = animCalls(stage);
    expect(calls.map((c) => c.name)).toEqual(['focusSpace', 'dropBuilding']);
    expect(calls[0].args[0]).toBe(1);
    expect(calls[1].args).toEqual([1, 5]);
  });

  it('BuildingSold: focusSpace poi removeBuilding', async () => {
    const stage = createFakeStage();
    const director = makeDirector(stage);
    const sold: GameEvent = {
      seq: 1,
      type: 'BuildingSold',
      playerId: 'p1',
      spaceIndex: 3,
      level: 4,
      refund: 50,
    };

    director.handleUpdate({ game: makeView(), events: [sold], reset: false });
    await director.whenIdle();

    const calls = animCalls(stage);
    expect(calls.map((c) => c.name)).toEqual(['focusSpace', 'removeBuilding']);
    expect(calls[1].args).toEqual([3, 4]);
  });

  it('Bankrupt: focusPlayer poi vanishToken', async () => {
    const stage = createFakeStage();
    const director = makeDirector(stage);
    const bankrupt: GameEvent = {
      seq: 1,
      type: 'Bankrupt',
      playerId: 'p2',
      creditorId: 'p1',
    };

    director.handleUpdate({ game: makeView(), events: [bankrupt], reset: false });
    await director.whenIdle();

    const calls = animCalls(stage);
    expect(calls.map((c) => c.name)).toEqual(['focusPlayer', 'vanishToken']);
    expect(calls[0].args[0]).toBe('p2');
    expect(calls[1].args).toEqual(['p2']);
  });

  it('GameEnded: scene mode gameover e celebrate', async () => {
    const stage = createFakeStage();
    const director = makeDirector(stage);
    const ended: GameEvent = {
      seq: 1,
      type: 'GameEnded',
      winnerId: 'p1',
      standings: [{ playerId: 'p1', cash: 2000, netWorth: 3500 }],
    };

    director.handleUpdate({
      game: makeView({ phase: 'game_over', winnerId: 'p1' }),
      events: [ended],
      reset: false,
    });
    await director.whenIdle();

    const calls = animCalls(stage);
    expect(calls.map((c) => c.name)).toEqual(['setSceneMode', 'celebrate']);
    expect(calls[0].args).toEqual(['gameover']);
    expect(calls[1].args).toEqual(['p1']);
  });

  it('PropertyBought e CardDiceRolled usano showDeed e rollDice', async () => {
    const stage = createFakeStage();
    const director = makeDirector(stage);
    const events: GameEvent[] = [
      { seq: 1, type: 'PropertyBought', playerId: 'p1', spaceIndex: 1, price: 60, viaAuction: false },
      { seq: 2, type: 'CardDiceRolled', playerId: 'p1', dice: [4, 6], total: 10 },
    ];

    director.handleUpdate({ game: makeView(), events, reset: false });
    await director.whenIdle();

    const calls = animCalls(stage);
    expect(calls.map((c) => c.name)).toEqual(['showDeed', 'focusDice', 'rollDice']);
    expect(calls[0].args).toEqual([1, 'p1']);
    expect(calls[2].args).toEqual([[4, 6], 'p1', undefined]);
  });

  it('eventi sconosciuti vengono ignorati senza crash', async () => {
    const stage = createFakeStage();
    const director = makeDirector(stage);
    const unknown = { seq: 1, type: 'EventoMaiVisto', foo: 42 } as unknown as GameEvent;

    director.handleUpdate({ game: makeView(), events: [unknown, moneyEvent], reset: false });
    await director.whenIdle();

    expect(animNames(stage)).toEqual(['flyMoney']);
  });

  it('un handler che fallisce non blocca la coda', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const stage = createFakeStage();
    stage.hooks.focusDice = () => Promise.reject(new Error('boom'));
    const director = makeDirector(stage);

    director.handleUpdate({ game: makeView(), events: [diceEvent, moneyEvent], reset: false });
    await director.whenIdle();

    expect(warn).toHaveBeenCalled();
    expect(animNames(stage)).toContain('flyMoney');
    expect(director.isIdle()).toBe(true);
  });
});

describe('director: carte pescate', () => {
  const revealEvent: GameEvent = {
    seq: 2,
    type: 'CardRevealed',
    playerId: 'p1',
    deck: 'chance',
    cardId: 'ch-01',
    text: 'Vai al VIA',
    effect: { type: 'advance', to: 0 },
  };
  const drawnEvent: GameEvent = { seq: 1, type: 'CardDrawn', playerId: 'p1', deck: 'chance' };

  it('CardDrawn seguito da CardRevealed dello stesso giocatore/mazzo: presentCard(true, cardId)', async () => {
    const stage = createFakeStage();
    const director = makeDirector(stage);

    director.handleUpdate({ game: makeView(), events: [drawnEvent, revealEvent], reset: false });
    await director.whenIdle();

    const calls = animCalls(stage);
    expect(calls.map((c) => c.name)).toEqual(['focusDeck', 'presentCard']);
    expect(calls[0].args[0]).toBe('chance');
    expect(calls[1].args).toEqual(['chance', true, 'ch-01']);
  });

  it('CardDrawn senza CardRevealed: mostra solo il dorso', async () => {
    const stage = createFakeStage();
    const director = makeDirector(stage);
    const drawnOther: GameEvent = { seq: 1, type: 'CardDrawn', playerId: 'p2', deck: 'community' };

    director.handleUpdate({ game: makeView(), events: [drawnOther], reset: false });
    await director.whenIdle();

    const calls = animCalls(stage);
    expect(calls.map((c) => c.name)).toEqual(['focusDeck', 'presentCard']);
    expect(calls[0].args[0]).toBe('community');
    expect(calls[1].args).toEqual(['community', false, null]);
  });

  it('CardRevealed con mazzo o giocatore diversi non viene consumato', async () => {
    const stage = createFakeStage();
    const director = makeDirector(stage);
    const wrongDeckReveal: GameEvent = {
      ...revealEvent,
      seq: 2,
      deck: 'community',
      cardId: 'cc-01',
    };

    director.handleUpdate({
      game: makeView(),
      events: [drawnEvent, wrongDeckReveal],
      reset: false,
    });
    await director.whenIdle();

    let calls = animCalls(stage);
    expect(calls.map((c) => c.name)).toEqual(['focusDeck', 'presentCard', 'focusDeck', 'presentCard']);
    expect(calls[1].args).toEqual(['chance', false, null]);
    expect(calls[3].args).toEqual(['community', true, 'cc-01']);

    stage.calls.length = 0;
    const otherPlayerReveal: GameEvent = { ...revealEvent, seq: 4, playerId: 'p2' };
    director.handleUpdate({
      game: makeView(),
      events: [drawnEvent, otherPlayerReveal],
      reset: false,
    });
    await director.whenIdle();

    calls = animCalls(stage);
    expect(calls[1].args).toEqual(['chance', false, null]);
    expect(calls[3].args).toEqual(['chance', true, 'ch-01']);
  });

  it('CardRevealed da solo mostra comunque la faccia', async () => {
    const stage = createFakeStage();
    const director = makeDirector(stage);

    director.handleUpdate({ game: makeView(), events: [revealEvent], reset: false });
    await director.whenIdle();

    const calls = animCalls(stage);
    expect(calls.map((c) => c.name)).toEqual(['focusDeck', 'presentCard']);
    expect(calls[1].args).toEqual(['chance', true, 'ch-01']);
  });

  it('CardResolved chiude la carta e riporta il focus sul giocatore', async () => {
    const stage = createFakeStage();
    const director = makeDirector(stage);
    const resolved: GameEvent = {
      seq: 1,
      type: 'CardResolved',
      playerId: 'p1',
      deck: 'chance',
      cardId: 'ch-01',
      text: 'Vai al VIA',
      effect: { type: 'advance', to: 0 },
    };

    director.handleUpdate({ game: makeView(), events: [resolved], reset: false });
    await director.whenIdle();

    const calls = animCalls(stage);
    expect(calls.map((c) => c.name)).toEqual(['dismissCard', 'focusPlayer']);
    expect(calls[1].args[0]).toBe('p1');
  });
});

describe('director: tempo di lettura e carta pendente', () => {
  const drawn: GameEvent[] = [
    { seq: 1, type: 'CardDrawn', playerId: 'p1', deck: 'chance' },
    {
      seq: 2,
      type: 'CardRevealed',
      playerId: 'p1',
      deck: 'chance',
      cardId: 'ch-01',
      text: 'Vai al VIA',
      effect: { type: 'advance', to: 0 },
    },
  ];
  const resolved = {
    seq: 3,
    type: 'CardResolved',
    playerId: 'p1',
    deck: 'chance',
    cardId: 'ch-01',
    text: 'Vai al VIA',
  } as GameEvent;

  /** Millisecondi fra la comparsa della carta e la sua chiusura, con conferma immediata. */
  async function readTime(viewerId: string): Promise<number> {
    vi.useFakeTimers();
    try {
      const stage = createFakeStage();
      let shownAt = 0;
      let closedAt = 0;
      stage.hooks.presentCard = async () => void (shownAt = Date.now());
      stage.hooks.dismissCard = async () => void (closedAt = Date.now());
      const director = makeDirector(stage, { isViewer: (id: string) => id === viewerId });
      director.handleUpdate({ game: makeView(), events: drawn, reset: false });
      director.handleUpdate({ game: makeView(), events: [resolved], reset: false });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(closedAt).toBeGreaterThan(0);
      return closedAt - shownAt;
    } finally {
      vi.useRealTimers();
    }
  }

  it('chi non ha pescato vede la carta per almeno 4 secondi, chi ha pescato non aspetta', async () => {
    expect(await readTime('p2')).toBeGreaterThanOrEqual(4000);
    expect(await readTime('p1')).toBeLessThan(1500);
  });

  it('rientro e modalità istantanea mostrano la carta pendente e la tolgono quando è risolta', async () => {
    const pendingView = makeView({
      phase: 'pending_card',
      pendingCard: {
        playerId: 'p2',
        deck: 'community',
        cardId: 'cc-01',
        text: 'Testo',
        effect: { type: 'collect', amount: 50 },
      },
    });
    const stage = createFakeStage();
    const director = makeDirector(stage, { speed: 0 });
    director.handleUpdate({ game: pendingView, events: [], reset: true });
    await director.whenIdle();
    expect(lastArgs(stage, 'presentCard')).toEqual(['community', true, 'cc-01']);

    stage.calls.length = 0;
    director.handleUpdate({ game: makeView(), events: [resolved], reset: false });
    await director.whenIdle();
    expect(stage.calls.some((c) => c.name === 'dismissCard')).toBe(true);
    expect(stage.calls.some((c) => c.name === 'presentCard')).toBe(false);
  });

  function lastArgs(stage: FakeStage, name: CallName): unknown[] | undefined {
    return stage.calls.filter((c) => c.name === name).at(-1)?.args;
  }
});

describe('director: reset, generazione e modalita istantanea', () => {
  it('reset: sync, dismissCard e setSceneMode, nessuna animazione degli eventi', async () => {
    const stage = createFakeStage();
    const director = makeDirector(stage);
    const view = makeView({ phase: 'game_over', winnerId: 'p1', seq: 10 });

    director.handleUpdate({
      game: view,
      events: [diceEvent, moveEvent, moneyEvent],
      reset: true,
    });
    await director.whenIdle();

    const calls = animCalls(stage);
    expect(calls.map((c) => c.name)).toEqual(['dismissCard', 'sync', 'setSceneMode']);
    expect(calls[1].args[0]).toBe(view);
    expect(calls[2].args).toEqual(['gameover']);
    expect(director.isIdle()).toBe(true);

    // Fase di gioco normale -> 'playing'
    stage.calls.length = 0;
    const playingView = makeView({ phase: 'awaiting_roll', seq: 11 });
    director.handleUpdate({ game: playingView, events: [diceEvent], reset: true });
    await director.whenIdle();

    const calls2 = animCalls(stage);
    expect(calls2.map((c) => c.name)).toEqual(['dismissCard', 'sync', 'setSceneMode']);
    expect(calls2[1].args[0]).toBe(playingView);
    expect(calls2[2].args).toEqual(['playing']);
  });

  it('reset durante un attesa annulla il worker (generation) e salta le chiamate successive', async () => {
    const stage = createFakeStage();
    let release: () => void = () => undefined;
    stage.hooks.moveToken = () =>
      new Promise<void>((resolve) => {
        release = resolve;
      });
    const director = makeDirector(stage);

    const paidMove: GameEvent = {
      seq: 1,
      type: 'TokenMoved',
      playerId: 'p1',
      from: 38,
      to: 3,
      path: [39, 0, 1, 2, 3],
      passedGo: true,
      salary: 200,
      reason: 'dice',
    };
    director.handleUpdate({ game: makeView(), events: [paidMove], reset: false });
    await vi.waitFor(() => expect(animNames(stage)).toContain('moveToken'));
    expect(director.isIdle()).toBe(false);

    const resetView = makeView({ seq: 20 });
    director.handleUpdate({ game: resetView, events: [], reset: true });
    expect(director.isIdle()).toBe(true);
    await director.whenIdle();

    const countAfterReset = stage.calls.length;
    release();
    await new Promise((resolve) => setTimeout(resolve, 25));

    // Nessuna flyMoney di stipendio dopo il reset.
    expect(stage.calls.length).toBe(countAfterReset);
    expect(animNames(stage)).not.toContain('flyMoney');
    expect(animCalls(stage).map((c) => c.name)).toEqual([
      'moveToken',
      'dismissCard',
      'sync',
      'setSceneMode',
    ]);
  });

  it('speed 0: sync dello stato finale e nessuna chiamata animata', async () => {
    const stage = createFakeStage();
    const director = makeDirector(stage, { speed: 0 });
    const view = makeView({ seq: 3, phase: 'awaiting_end_turn' });

    director.handleUpdate({ game: view, events: [diceEvent, moveEvent, moneyEvent], reset: false });
    expect(director.isIdle()).toBe(true);
    await director.whenIdle();

    const calls = animCalls(stage);
    expect(calls.map((c) => c.name)).toEqual(['sync', 'setSceneMode']);
    expect(calls[0].args[0]).toBe(view);
    expect(calls[1].args).toEqual(['playing']);
    expect(calls.some((c) => c.name === 'rollDice' || c.name === 'flyMoney')).toBe(false);
  });

  it('reducedMotion: come speed 0, e game over imposta scene mode gameover', async () => {
    const stage = createFakeStage();
    const director = makeDirector(stage, { reducedMotion: true, speed: 1 });
    const view = makeView({ seq: 5, phase: 'game_over', winnerId: 'p1' });

    director.handleUpdate({ game: view, events: [moneyEvent], reset: false });
    await director.whenIdle();

    const calls = animCalls(stage);
    expect(calls.map((c) => c.name)).toEqual(['sync', 'setSceneMode']);
    expect(calls[1].args).toEqual(['gameover']);
  });

  it('speed 2: chiama setAnimationSpeed(2) e dimezza le pause', async () => {
    vi.useFakeTimers();
    const stage = createFakeStage();
    const director = makeDirector(stage, { speed: 2 });

    director.handleUpdate({ game: makeView(), events: [rentEvent], reset: false });
    expect(stage.calls.some((c) => c.name === 'setAnimationSpeed' && c.args[0] === 2)).toBe(true);

    await vi.advanceTimersByTimeAsync(0);
    expect(animNames(stage)).toEqual(['focusSpace']);
    expect(director.isIdle()).toBe(false);

    // Pausa breve 300ms / 2 = 150ms
    await vi.advanceTimersByTimeAsync(110);
    expect(director.isIdle()).toBe(false);
    await vi.advanceTimersByTimeAsync(60);
    expect(director.isIdle()).toBe(true);
  });

  it('speed 1: la pausa breve dura 300ms', async () => {
    vi.useFakeTimers();
    const stage = createFakeStage();
    const director = makeDirector(stage, { speed: 1 });

    director.handleUpdate({ game: makeView(), events: [rentEvent], reset: false });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(160);
    expect(director.isIdle()).toBe(false);
    await vi.advanceTimersByTimeAsync(160);
    expect(director.isIdle()).toBe(true);
  });

  it('i setter aggiornano le opzioni e lo stage', () => {
    const stage = createFakeStage();
    const director = makeDirector(stage);

    director.handleUpdate({ game: makeView(), events: [], reset: false });
    expect(lastArg(stage, 'setAnimationSpeed')).toBe(1);
    expect(lastArg(stage, 'setCameraMode')).toBe('overview');

    director.setSpeed(2);
    expect(lastArg(stage, 'setAnimationSpeed')).toBe(2);

    director.setReducedMotion(true);
    expect(lastArg(stage, 'setAnimationSpeed')).toBe(0);

    director.setReducedMotion(false);
    expect(lastArg(stage, 'setAnimationSpeed')).toBe(2);

    director.setCameraMode('free');
    expect(lastArg(stage, 'setCameraMode')).toBe('free');

    director.setCameraMode('dynamic');
    expect(lastArg(stage, 'setCameraMode')).toBe('dynamic');

    director.setSpeed(1);
    expect(lastArg(stage, 'setAnimationSpeed')).toBe(1);
  });

  it('setSpeed(0) durante un animazione annulla, sincronizza e sblocca whenIdle', async () => {
    const stage = createFakeStage();
    let release: () => void = () => undefined;
    stage.hooks.moveToken = () =>
      new Promise<void>((resolve) => {
        release = resolve;
      });
    const director = makeDirector(stage);
    const view = makeView({ seq: 7 });
    const paidMove: GameEvent = {
      seq: 1,
      type: 'TokenMoved',
      playerId: 'p1',
      from: 38,
      to: 3,
      path: [39, 0, 1, 2, 3],
      passedGo: true,
      salary: 200,
      reason: 'dice',
    };

    director.handleUpdate({ game: view, events: [paidMove], reset: false });
    await vi.waitFor(() => expect(animNames(stage)).toContain('moveToken'));
    expect(director.isIdle()).toBe(false);

    director.setSpeed(0);
    expect(director.isIdle()).toBe(true);
    await director.whenIdle();

    expect(lastArg(stage, 'setAnimationSpeed')).toBe(0);
    const syncCall = stage.calls.find((c) => c.name === 'sync');
    expect(syncCall?.args[0]).toBe(view);

    const countAfterFlush = stage.calls.length;
    release();
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(stage.calls.length).toBe(countAfterFlush);
    expect(animNames(stage)).not.toContain('flyMoney');
  });

  it('clear e dispose svuotano la coda e sbloccano whenIdle', async () => {
    const stage = createFakeStage();
    let release: () => void = () => undefined;
    stage.hooks.focusDice = () =>
      new Promise<void>((resolve) => {
        release = resolve;
      });
    const director = makeDirector(stage);

    director.handleUpdate({ game: makeView(), events: [diceEvent, moneyEvent], reset: false });
    await vi.waitFor(() => expect(animNames(stage)).toContain('focusDice'));
    expect(director.isIdle()).toBe(false);

    const idle = director.whenIdle();
    director.clear();
    await expect(idle).resolves.toBeUndefined();
    expect(director.isIdle()).toBe(true);

    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(animNames(stage)).toEqual(['focusDice']);

    director.dispose();
    stage.calls.length = 0;
    director.handleUpdate({ game: makeView(), events: [moneyEvent], reset: false });
    director.handleUpdate({ game: makeView(), events: [diceEvent], reset: true });
    expect(animNames(stage)).toEqual([]);
    expect(director.isIdle()).toBe(true);
    await expect(director.whenIdle()).resolves.toBeUndefined();
  });

  it('quando lo stage e null risolve subito senza errori', async () => {
    setStage(null);
    const director = createDirector({
      speed: 1,
      reducedMotion: false,
      muted: true,
      cameraMode: 'overview',
    });

    director.handleUpdate({
      game: makeView(),
      events: [diceEvent, rentEvent, moneyEvent],
      reset: false,
    });
    await director.whenIdle();
    expect(director.isIdle()).toBe(true);

    director.handleUpdate({ game: makeView(), events: [diceEvent], reset: true });
    expect(director.isIdle()).toBe(true);
    await expect(director.whenIdle()).resolves.toBeUndefined();
  });
});

/* -------------------------------------------------------------------------- */
/*                       callback di presentazione, deed                      */
/* -------------------------------------------------------------------------- */

const offeredEvent: GameEvent = {
  seq: 5,
  type: 'PropertyOffered',
  playerId: 'p1',
  spaceIndex: 1,
  price: 60,
};

const boughtEvent: GameEvent = {
  seq: 6,
  type: 'PropertyBought',
  playerId: 'p1',
  spaceIndex: 1,
  price: 60,
  viaAuction: false,
};

describe('director: callback di presentazione e deed', () => {
  it('ordine: busy → eventi → rollSettled prima del movimento → modal → idle', async () => {
    const stage = createFakeStage();
    const log: CallbackLogEntry[] = [];
    const director = makeDirector(stage, { callbacks: makeCallbacks(stage, log) });
    const view = makeView({ seq: 5, phase: 'pending_purchase' });

    director.handleUpdate({
      game: view,
      events: [diceEvent, moveEvent, offeredEvent],
      reset: false,
    });
    await director.whenIdle();

    expect(log.map((e) => e.name)).toEqual([
      'busy',
      'presented:DiceRolled',
      'roll:DiceRolled',
      'presented:TokenMoved',
      'presented:PropertyOffered',
      'modal:purchase',
      'idle',
    ]);

    const rollEntry = log.find((e) => e.name === 'roll:DiceRolled')!;
    expect(rollEntry.detail).toBe(diceEvent);
    // rollSettled dopo rollDice risolto (dadi fermi) e prima del movimento del token
    expect(callIndex(stage, 'rollDice')).toBeGreaterThanOrEqual(0);
    expect(callIndex(stage, 'rollDice')).toBeLessThan(rollEntry.calls);
    expect(stage.calls.slice(0, rollEntry.calls).some((c) => c.name === 'moveToken')).toBe(false);

    // openDeed prima di onModalReady('purchase')
    const modalEntry = log.find((e) => e.name === 'modal:purchase')!;
    expect(modalEntry.detail).toBe(offeredEvent.seq);
    const openDeedIdx = callIndex(stage, 'openDeed');
    expect(openDeedIdx).toBeGreaterThanOrEqual(0);
    expect(openDeedIdx).toBeLessThan(modalEntry.calls);

    expect(log[log.length - 1]!.detail).toBe(view.seq);
  });

  it('CardDiceRolled chiama onRollSettled dopo rollDice', async () => {
    const stage = createFakeStage();
    const log: CallbackLogEntry[] = [];
    const director = makeDirector(stage, { callbacks: makeCallbacks(stage, log) });
    const cardDice: GameEvent = {
      seq: 1,
      type: 'CardDiceRolled',
      playerId: 'p1',
      dice: [4, 6],
      total: 10,
    };

    director.handleUpdate({ game: makeView(), events: [cardDice, moneyEvent], reset: false });
    await director.whenIdle();

    expect(log.map((e) => e.name)).toEqual([
      'busy',
      'presented:CardDiceRolled',
      'roll:CardDiceRolled',
      'presented:MoneyTransferred',
      'idle',
    ]);
    const rollEntry = log.find((e) => e.name === 'roll:CardDiceRolled')!;
    expect(rollEntry.detail).toBe(cardDice);
    expect(callIndex(stage, 'rollDice')).toBeLessThan(rollEntry.calls);
  });

  it('carta: presentCard prima di onModalReady(card) e CardDrawn+CardRevealed in ordine', async () => {
    const stage = createFakeStage();
    const log: CallbackLogEntry[] = [];
    const director = makeDirector(stage, { callbacks: makeCallbacks(stage, log) });
    const drawn: GameEvent = { seq: 10, type: 'CardDrawn', playerId: 'p1', deck: 'chance' };
    const reveal: GameEvent = {
      seq: 11,
      type: 'CardRevealed',
      playerId: 'p1',
      deck: 'chance',
      cardId: 'ch-01',
      text: 'Vai al VIA',
      effect: { type: 'advance', to: 0 },
    };

    director.handleUpdate({
      game: makeView({ seq: 11, phase: 'pending_card' }),
      events: [drawn, reveal],
      reset: false,
    });
    await director.whenIdle();

    expect(log.map((e) => e.name)).toEqual([
      'busy',
      'presented:CardDrawn',
      'presented:CardRevealed',
      'modal:card',
      'idle',
    ]);
    const modalEntry = log.find((e) => e.name === 'modal:card')!;
    expect(modalEntry.detail).toBe(11);
    expect(callIndex(stage, 'focusDeck')).toBeGreaterThanOrEqual(0);
    expect(callIndex(stage, 'presentCard')).toBeGreaterThanOrEqual(0);
    expect(callIndex(stage, 'presentCard')).toBeLessThan(modalEntry.calls);
    const presentCall = stage.calls.find((c) => c.name === 'presentCard');
    expect(presentCall?.args).toEqual(['chance', true, 'ch-01']);
  });

  it('acquisto: openDeed prima del modale purchase, poi PropertyBought lo sposta con showDeed senza chiuderlo', async () => {
    const stage = createFakeStage();
    const log: CallbackLogEntry[] = [];
    const director = makeDirector(stage, { callbacks: makeCallbacks(stage, log) });

    director.handleUpdate({
      game: makeView({ seq: 5, phase: 'pending_purchase' }),
      events: [offeredEvent],
      reset: false,
    });
    await director.whenIdle();

    expect(animNames(stage)).toEqual(['focusSpace', 'openDeed']);
    expect(log.map((e) => e.name)).toEqual([
      'busy',
      'presented:PropertyOffered',
      'modal:purchase',
      'idle',
    ]);
    const modalEntry = log.find((e) => e.name === 'modal:purchase')!;
    expect(callIndex(stage, 'openDeed')).toBeLessThan(modalEntry.calls);

    stage.calls.length = 0;
    log.length = 0;
    director.handleUpdate({
      game: makeView({ seq: 6, phase: 'awaiting_end_turn' }),
      events: [boughtEvent],
      reset: false,
    });
    await director.whenIdle();

    expect(animNames(stage)).toEqual(['showDeed']);
    expect(stage.calls.find((c) => c.name === 'showDeed')?.args).toEqual([1, 'p1']);
    expect(log.map((e) => e.name)).toEqual(['busy', 'presented:PropertyBought', 'idle']);
  });

  it('asta: openDeed prima di onModalReady(auction); AuctionEnded senza vincitore chiude il deed', async () => {
    const stage = createFakeStage();
    const log: CallbackLogEntry[] = [];
    const director = makeDirector(stage, { callbacks: makeCallbacks(stage, log) });
    const auctionStarted: GameEvent = {
      seq: 20,
      type: 'AuctionStarted',
      spaceIndex: 3,
      minBid: 10,
      bidders: ['p1', 'p2'],
    };

    director.handleUpdate({
      game: makeView({ seq: 20, phase: 'auction' }),
      events: [auctionStarted],
      reset: false,
    });
    await director.whenIdle();

    expect(animNames(stage)).toEqual(['focusSpace', 'openDeed']);
    expect(log.map((e) => e.name)).toEqual([
      'busy',
      'presented:AuctionStarted',
      'modal:auction',
      'idle',
    ]);
    const modalEntry = log.find((e) => e.name === 'modal:auction')!;
    expect(modalEntry.detail).toBe(20);
    expect(callIndex(stage, 'openDeed')).toBeLessThan(modalEntry.calls);

    stage.calls.length = 0;
    log.length = 0;
    const noWinner: GameEvent = {
      seq: 21,
      type: 'AuctionEnded',
      spaceIndex: 3,
      winnerId: null,
      amount: 0,
    };
    director.handleUpdate({
      game: makeView({ seq: 21, phase: 'awaiting_end_turn' }),
      events: [noWinner],
      reset: false,
    });
    await director.whenIdle();

    expect(animNames(stage)).toEqual(['closeDeed']);
    expect(log.map((e) => e.name)).toEqual(['busy', 'presented:AuctionEnded', 'idle']);
  });

  it('asta con vincitore: il contratto resta aperto finché PropertyBought lo sposta con showDeed', async () => {
    const stage = createFakeStage();
    const log: CallbackLogEntry[] = [];
    const director = makeDirector(stage, { callbacks: makeCallbacks(stage, log) });
    const auctionStarted: GameEvent = {
      seq: 20,
      type: 'AuctionStarted',
      spaceIndex: 3,
      minBid: 10,
      bidders: ['p1', 'p2'],
    };
    const winner: GameEvent = {
      seq: 21,
      type: 'AuctionEnded',
      spaceIndex: 3,
      winnerId: 'p2',
      amount: 20,
    };
    const boughtAuction: GameEvent = {
      seq: 22,
      type: 'PropertyBought',
      playerId: 'p2',
      spaceIndex: 3,
      price: 20,
      viaAuction: true,
    };

    director.handleUpdate({
      game: makeView({ seq: 22, phase: 'awaiting_end_turn' }),
      events: [auctionStarted, winner, boughtAuction],
      reset: false,
    });
    await director.whenIdle();

    expect(animNames(stage)).toEqual(['focusSpace', 'openDeed', 'showDeed']);
    expect(log.map((e) => e.name)).toEqual([
      'busy',
      'presented:AuctionStarted',
      'modal:auction',
      'presented:AuctionEnded',
      'presented:PropertyBought',
      'idle',
    ]);
  });

  it('DebtStarted e GameEnded: animazioni poi onModalReady(debt/gameover)', async () => {
    const stage = createFakeStage();
    const log: CallbackLogEntry[] = [];
    const director = makeDirector(stage, { callbacks: makeCallbacks(stage, log) });
    const debtStarted: GameEvent = {
      seq: 7,
      type: 'DebtStarted',
      debtorId: 'p1',
      creditorId: 'bank',
      amount: 150,
      reason: 'tax',
    };

    director.handleUpdate({
      game: makeView({ seq: 7, phase: 'pending_debt' }),
      events: [debtStarted],
      reset: false,
    });
    await director.whenIdle();

    expect(animNames(stage)).toEqual(['focusPlayer']);
    expect(log.map((e) => e.name)).toEqual([
      'busy',
      'presented:DebtStarted',
      'modal:debt',
      'idle',
    ]);
    expect(log.find((e) => e.name === 'modal:debt')?.detail).toBe(7);

    stage.calls.length = 0;
    log.length = 0;
    const ended: GameEvent = {
      seq: 8,
      type: 'GameEnded',
      winnerId: 'p1',
      standings: [{ playerId: 'p1', cash: 2000, netWorth: 3500 }],
    };
    director.handleUpdate({
      game: makeView({ seq: 8, phase: 'game_over', winnerId: 'p1' }),
      events: [ended],
      reset: false,
    });
    await director.whenIdle();

    expect(animNames(stage)).toEqual(['setSceneMode', 'celebrate']);
    expect(log.map((e) => e.name)).toEqual([
      'busy',
      'presented:GameEnded',
      'modal:gameover',
      'idle',
    ]);
    expect(log.find((e) => e.name === 'modal:gameover')?.detail).toBe(8);
  });

  it('reset: nessun callback, dismissCard, closeDeed, sync e scene mode', async () => {
    const stage = createFakeStage();
    const log: CallbackLogEntry[] = [];
    const director = makeDirector(stage, { callbacks: makeCallbacks(stage, log) });

    director.handleUpdate({
      game: makeView({ seq: 5, phase: 'pending_purchase' }),
      events: [offeredEvent],
      reset: false,
    });
    await director.whenIdle();
    expect(callIndex(stage, 'openDeed')).toBeGreaterThanOrEqual(0);

    log.length = 0;
    stage.calls.length = 0;
    const resetView = makeView({ seq: 6, phase: 'awaiting_roll' });
    director.handleUpdate({
      game: resetView,
      events: [diceEvent, moveEvent],
      reset: true,
    });
    await director.whenIdle();

    expect(log).toEqual([]);
    expect(animNames(stage)).toEqual(['dismissCard', 'closeDeed', 'sync', 'setSceneMode']);
    expect(lastArg(stage, 'sync')).toBe(resetView);
    expect(lastArg(stage, 'setSceneMode')).toBe('playing');
  });

  it('modalità istantanea (speed 0): callback per evento, sync e modal oppure idle', async () => {
    const stage = createFakeStage();
    const log: CallbackLogEntry[] = [];
    const director = makeDirector(stage, {
      speed: 0,
      callbacks: makeCallbacks(stage, log),
    });
    const view = makeView({ seq: 9, phase: 'awaiting_end_turn' });

    director.handleUpdate({
      game: view,
      events: [diceEvent, moveEvent, moneyEvent],
      reset: false,
    });
    expect(log.map((e) => e.name)).toEqual([
      'busy',
      'presented:DiceRolled',
      'roll:DiceRolled',
      'presented:TokenMoved',
      'presented:MoneyTransferred',
      'idle',
    ]);
    expect(log[log.length - 1]!.detail).toBe(9);
    expect(animNames(stage)).toEqual(['sync', 'setSceneMode']);
    expect(lastArg(stage, 'sync')).toBe(view);
    expect(lastArg(stage, 'setSceneMode')).toBe('playing');

    stage.calls.length = 0;
    log.length = 0;
    const purchaseView = makeView({ seq: 10, phase: 'pending_purchase' });
    director.handleUpdate({ game: purchaseView, events: [diceEvent], reset: false });

    expect(log.map((e) => e.name)).toEqual([
      'busy',
      'presented:DiceRolled',
      'roll:DiceRolled',
      'modal:purchase',
    ]);
    expect(log[log.length - 1]!.detail).toBe(10);
    expect(animNames(stage)).toEqual(['sync', 'setSceneMode']);
    expect(lastArg(stage, 'sync')).toBe(purchaseView);
  });

  it('reducedMotion: come istantaneo, con onModalReady nella fase modale', async () => {
    const stage = createFakeStage();
    const log: CallbackLogEntry[] = [];
    const director = makeDirector(stage, {
      reducedMotion: true,
      speed: 1,
      callbacks: makeCallbacks(stage, log),
    });
    const view = makeView({ seq: 11, phase: 'game_over', winnerId: 'p1' });

    director.handleUpdate({ game: view, events: [moneyEvent], reset: false });

    expect(log.map((e) => e.name)).toEqual([
      'busy',
      'presented:MoneyTransferred',
      'modal:gameover',
    ]);
    expect(log[log.length - 1]!.detail).toBe(11);
    expect(animNames(stage)).toEqual(['sync', 'setSceneMode']);
    expect(lastArg(stage, 'setSceneMode')).toBe('gameover');
  });
});

/* -------------------------------------------------------------------------- */
/*                                   camera                                   */
/* -------------------------------------------------------------------------- */

describe('director: camera', () => {
  it('default overview: setCameraMode overview e nessun resetCamera a fine batch', async () => {
    const stage = createFakeStage();
    setStage(stage.api);
    const director = createDirector({ speed: 1, muted: true });

    director.handleUpdate({ game: makeView({ seq: 1 }), events: [moneyEvent], reset: false });
    await director.whenIdle();

    expect(lastArg(stage, 'setCameraMode')).toBe('overview');
    expect(animNames(stage)).toEqual(['flyMoney']);
    expect(animNames(stage)).not.toContain('resetCamera');
  });

  it('setCameraMode viene inviato allo stage a ogni update', () => {
    const stage = createFakeStage();
    const director = makeDirector(stage);

    director.handleUpdate({ game: makeView({ seq: 1 }), events: [], reset: false });
    director.handleUpdate({ game: makeView({ seq: 2 }), events: [], reset: false });

    const cameraCalls = stage.calls.filter((c) => c.name === 'setCameraMode');
    expect(cameraCalls.length).toBeGreaterThanOrEqual(2);
    expect(cameraCalls.every((c) => c.args[0] === 'overview')).toBe(true);
  });

  it('dynamic: dopo onIdle chiama resetCamera(1200) a fine batch senza modale', async () => {
    const stage = createFakeStage();
    const log: CallbackLogEntry[] = [];
    const director = makeDirector(stage, {
      cameraMode: 'dynamic',
      callbacks: makeCallbacks(stage, log),
    });

    director.handleUpdate({ game: makeView({ seq: 1 }), events: [moneyEvent], reset: false });
    await director.whenIdle();

    expect(lastArg(stage, 'setCameraMode')).toBe('dynamic');
    expect(log.map((e) => e.name)).toEqual(['busy', 'presented:MoneyTransferred', 'idle']);
    const idleEntry = log.find((e) => e.name === 'idle')!;
    expect(stage.calls.slice(0, idleEntry.calls).some((c) => c.name === 'resetCamera')).toBe(false);
    expect(callIndex(stage, 'resetCamera')).toBeGreaterThanOrEqual(idleEntry.calls);
    expect(lastArg(stage, 'resetCamera')).toBe(1200);
    expect(animNames(stage)).toEqual(['flyMoney', 'resetCamera']);
  });

  it('dynamic con modale: nessun resetCamera a fine batch', async () => {
    const stage = createFakeStage();
    const log: CallbackLogEntry[] = [];
    const director = makeDirector(stage, {
      cameraMode: 'dynamic',
      callbacks: makeCallbacks(stage, log),
    });

    director.handleUpdate({
      game: makeView({ seq: 5, phase: 'pending_purchase' }),
      events: [offeredEvent],
      reset: false,
    });
    await director.whenIdle();

    expect(log.map((e) => e.name)).toEqual([
      'busy',
      'presented:PropertyOffered',
      'modal:purchase',
      'idle',
    ]);
    expect(animNames(stage)).toEqual(['focusSpace', 'openDeed']);
    expect(animNames(stage)).not.toContain('resetCamera');
  });

  it('overview e free non chiamano resetCamera a fine batch', async () => {
    for (const mode of ['overview', 'free'] as const) {
      const stage = createFakeStage();
      const director = makeDirector(stage, { cameraMode: mode });

      director.handleUpdate({ game: makeView({ seq: 1 }), events: [moneyEvent], reset: false });
      await director.whenIdle();

      expect(animNames(stage)).toEqual(['flyMoney']);
      expect(lastArg(stage, 'setCameraMode')).toBe(mode);
    }
  });

  it('setCameraMode aggiorna il comportamento del batch successivo', async () => {
    const stage = createFakeStage();
    const director = makeDirector(stage);

    director.setCameraMode('dynamic');
    expect(lastArg(stage, 'setCameraMode')).toBe('dynamic');
    director.handleUpdate({ game: makeView({ seq: 1 }), events: [moneyEvent], reset: false });
    await director.whenIdle();
    expect(lastArg(stage, 'resetCamera')).toBe(1200);

    director.setCameraMode('overview');
    expect(lastArg(stage, 'setCameraMode')).toBe('overview');
    stage.calls.length = 0;
    director.handleUpdate({ game: makeView({ seq: 2 }), events: [moneyEvent], reset: false });
    await director.whenIdle();
    expect(animNames(stage)).toEqual(['flyMoney']);
  });
});

/* -------------------------------------------------------------------------- */
/*                                humanizeEvent                               */
/* -------------------------------------------------------------------------- */

const card = {
  cardId: 'ch-01',
  text: 'Vai al VIA e ritira M 200',
  effect: { type: 'advance', to: 0 } as const,
};

const allEvents: GameEvent[] = [
  { seq: 1, type: 'GameStarted', playerIds: ['p1', 'p2'], startingPlayerId: 'p1', themeId: 'classic', options: { ...DEFAULT_ROOM_OPTIONS } },
  { seq: 2, type: 'TurnStarted', playerId: 'p1', turnNumber: 1, rollAgain: false, inJail: false },
  { seq: 3, type: 'DiceRolled', playerId: 'p1', dice: [3, 3], total: 6, doubles: true, inJail: false },
  { seq: 4, type: 'TokenMoved', playerId: 'p1', from: 0, to: 5, path: [1, 2, 3, 4, 5], passedGo: false, salary: 200, reason: 'dice' },
  { seq: 5, type: 'RentCharged', payerId: 'p1', ownerId: 'p2', spaceIndex: 5, amount: 1500, fullGroup: false },
  { seq: 6, type: 'MoneyTransferred', from: 'p1', to: 'bank', amount: 1500, reason: 'purchase', spaceIndex: 1 },
  { seq: 7, type: 'PropertyOffered', playerId: 'p1', spaceIndex: 1, price: 60 },
  { seq: 8, type: 'PropertyBought', playerId: 'p1', spaceIndex: 1, price: 60, viaAuction: false },
  { seq: 9, type: 'AuctionStarted', spaceIndex: 3, minBid: 10, bidders: ['p1', 'p2'] },
  { seq: 10, type: 'BidPlaced', playerId: 'p2', amount: 20, spaceIndex: 3 },
  { seq: 11, type: 'BidPassed', playerId: 'p1', spaceIndex: 3 },
  { seq: 12, type: 'AuctionEnded', spaceIndex: 3, winnerId: 'p2', amount: 20 },
  { seq: 13, type: 'CardDrawn', playerId: 'p1', deck: 'chance' },
  { seq: 14, type: 'CardRevealed', playerId: 'p1', deck: 'chance', ...card },
  { seq: 15, type: 'CardResolved', playerId: 'p1', deck: 'chance', ...card },
  { seq: 16, type: 'CardDiceRolled', playerId: 'p1', dice: [4, 5], total: 9 },
  { seq: 17, type: 'JailRelease', playerId: 'p1', method: 'fine' },
  { seq: 18, type: 'Jailed', playerId: 'p2', reason: 'goto' },
  { seq: 19, type: 'BuildingBuilt', playerId: 'p1', spaceIndex: 1, level: 3 },
  { seq: 20, type: 'BuildingSold', playerId: 'p1', spaceIndex: 1, level: 2, refund: 50 },
  { seq: 21, type: 'PropertyMortgaged', playerId: 'p1', spaceIndex: 3, amount: 30 },
  { seq: 22, type: 'PropertyUnmortgaged', playerId: 'p1', spaceIndex: 3, cost: 33 },
  { seq: 23, type: 'RepairsAssessed', playerId: 'p1', houses: 3, hotels: 1, amount: 475 },
  { seq: 24, type: 'TradeProposed', tradeId: 't1', fromPlayerId: 'p1', toPlayerId: 'p2', give: { cash: 100, propertyIds: [1], jailCards: 0 }, receive: { cash: 0, propertyIds: [3], jailCards: 1 } },
  { seq: 25, type: 'TradeAccepted', tradeId: 't1', fromPlayerId: 'p1', toPlayerId: 'p2' },
  { seq: 26, type: 'TradeDeclined', tradeId: 't2', fromPlayerId: 'p2', toPlayerId: 'p1' },
  { seq: 27, type: 'TradeCancelled', tradeId: 't3', fromPlayerId: 'p1', toPlayerId: 'p2' },
  { seq: 28, type: 'DebtStarted', debtorId: 'p1', creditorId: 'p2', amount: 300, reason: 'rent' },
  { seq: 29, type: 'DebtPaid', debtorId: 'p1', creditorId: 'p2', amount: 300 },
  { seq: 30, type: 'Bankrupt', playerId: 'p1', creditorId: 'p2' },
  { seq: 31, type: 'TurnEnded', playerId: 'p1', nextPlayerId: 'p2' },
  { seq: 32, type: 'GameEnded', winnerId: 'p1', standings: [{ playerId: 'p1', cash: 2000, netWorth: 3500 }, { playerId: 'p2', cash: 0, netWorth: 0 }] },
];

describe('humanizeEvent', () => {
  const theme = makeTheme();
  const view = makeView();

  it('produce una frase non vuota per ogni tipo di evento, anche con view null', () => {
    const types = new Set(allEvents.map((e) => e.type));
    expect(types.size).toBe(32);

    for (const event of allEvents) {
      const text = humanizeEvent(event, theme, view);
      expect(typeof text, event.type).toBe('string');
      expect(text.trim().length, event.type).toBeGreaterThan(3);

      const withoutView = humanizeEvent(event, theme, null);
      expect(withoutView.trim().length, `${event.type} (view null)`).toBeGreaterThan(3);
    }
  });

  it('non lancia eccezioni con tema incompleto o assente', () => {
    const brokenTheme = { id: 'classic', name: 'vuoto', spaces: [] } as unknown as Theme;
    for (const event of allEvents) {
      expect(() => humanizeEvent(event, brokenTheme, null), event.type).not.toThrow();
      expect(() => humanizeEvent(event, undefined as unknown as Theme, null), event.type).not.toThrow();
    }
    const moved = allEvents.find((e) => e.type === 'TokenMoved')!;
    expect(humanizeEvent(moved, brokenTheme, null)).toContain('casella 5');
  });

  it('formatta importi con separatore migliaia italiano e nomi da view/tema', () => {
    const rent: GameEvent = {
      seq: 1,
      type: 'RentCharged',
      payerId: 'p1',
      ownerId: 'p2',
      spaceIndex: 5,
      amount: 1500,
      fullGroup: false,
    };
    expect(humanizeEvent(rent, theme, view)).toBe(
      'Alice paga € 1.500 di affitto a Bob per Stazione Sud.',
    );

    const purchase: GameEvent = {
      seq: 2,
      type: 'MoneyTransferred',
      from: 'p1',
      to: 'bank',
      amount: 1500000,
      reason: 'purchase',
      spaceIndex: 1,
    };
    expect(humanizeEvent(purchase, theme, view)).toBe(
      'Alice acquista Vicolo Corto per € 1.500.000.',
    );
  });

  it('usa € come fallback quando il tema non espone la valuta', () => {
    const rent = allEvents.find((e) => e.type === 'RentCharged')!;
    const withoutCurrency = {
      ...theme,
      labels: { ...theme.labels, currency: '' },
    } as Theme;
    expect(humanizeEvent(rent, withoutCurrency, view)).toContain('€ 1.500');
    expect(humanizeEvent(rent, undefined as unknown as Theme, view)).toContain('€ 1.500');
  });

  it('descrive dadi, movimento, carte, costruzioni, scambi, debiti e fine partita', () => {
    const dice = allEvents.find((e) => e.type === 'DiceRolled')!;
    expect(humanizeEvent(dice, theme, view)).toBe('Alice lancia i dadi: 3 + 3 = 6 (doppio!).');
    expect(humanizeEvent(dice, theme, null)).toContain('Giocatore lancia i dadi');

    const moved: GameEvent = {
      seq: 1,
      type: 'TokenMoved',
      playerId: 'p1',
      from: 38,
      to: 3,
      path: [39, 0, 1, 2, 3],
      passedGo: true,
      salary: 200,
      reason: 'dice',
    };
    const movedText = humanizeEvent(moved, theme, view);
    expect(movedText).toContain('Alice avanza di 5 caselle');
    expect(movedText).toContain('da Passeggio del Lungomare a Viale dei Giardini');
    expect(movedText).toContain('incassa € 200 di stipendio');

    const revealed = allEvents.find((e) => e.type === 'CardRevealed')!;
    const revealedText = humanizeEvent(revealed, theme, view);
    expect(revealedText).toContain('Alice');
    expect(revealedText).toContain('«Vai al VIA e ritira M 200»');
    expect(revealedText).toContain('vai a VIA!');

    const resolved = allEvents.find((e) => e.type === 'CardResolved')!;
    expect(humanizeEvent(resolved, theme, view)).toContain('«Vai al VIA e ritira M 200»');

    const drawn = allEvents.find((e) => e.type === 'CardDrawn')!;
    const drawnText = humanizeEvent(drawn, theme, view);
    expect(drawnText).toContain('Alice pesca una carta');
    expect(drawnText).toContain('Probabilità');
    expect(drawnText).not.toContain('Vai al VIA');

    const built: GameEvent = {
      seq: 1,
      type: 'BuildingBuilt',
      playerId: 'p1',
      spaceIndex: 1,
      level: 5,
    };
    expect(humanizeEvent(built, theme, view)).toBe('Alice costruisce un albergo su Vicolo Corto.');

    const proposed = allEvents.find((e) => e.type === 'TradeProposed')!;
    expect(humanizeEvent(proposed, theme, view)).toBe(
      'Alice propone a Bob uno scambio: dà € 100 e Vicolo Corto e riceve Viale dei Giardini e 1 carta uscita di prigione.',
    );

    const bankruptBank: GameEvent = {
      seq: 1,
      type: 'Bankrupt',
      playerId: 'p2',
      creditorId: 'bank',
    };
    expect(humanizeEvent(bankruptBank, theme, view)).toContain('tornano alla banca');

    const bankruptPlayer = allEvents.find((e) => e.type === 'Bankrupt')!;
    expect(humanizeEvent(bankruptPlayer, theme, view)).toContain('passano a Bob');

    const ended = allEvents.find((e) => e.type === 'GameEnded')!;
    expect(humanizeEvent(ended, theme, view)).toBe(
      'Alice vince la partita con € 3.500 di patrimonio!',
    );

    const debt: GameEvent = {
      seq: 1,
      type: 'DebtStarted',
      debtorId: 'p1',
      creditorId: 'bank',
      amount: 50,
      reason: 'jailFine',
    };
    const debtText = humanizeEvent(debt, theme, view);
    expect(debtText).toContain('Alice deve € 50 alla banca per la multa');
  });

  it('copre tutti i motivi di MoneyTransferred e le varianti principali', () => {
    const reasons = [
      'rent',
      'purchase',
      'auction',
      'tax',
      'jailFine',
      'card',
      'build',
      'sellBuilding',
      'mortgage',
      'unmortgage',
      'trade',
      'repairs',
      'pot',
      'debt',
      'other',
    ] as const;

    for (const reason of reasons) {
      const event: GameEvent = {
        seq: 1,
        type: 'MoneyTransferred',
        from: reason === 'pot' ? 'pot' : 'p1',
        to: reason === 'pot' ? 'p2' : reason === 'mortgage' || reason === 'sellBuilding' ? 'p1' : 'bank',
        amount: 1500,
        reason,
        spaceIndex: 1,
      };
      const text = humanizeEvent(event, theme, view);
      expect(text.trim().length, reason).toBeGreaterThan(5);
      expect(text, reason).toContain('€ 1.500');
    }

    const potEvent: GameEvent = {
      seq: 1,
      type: 'MoneyTransferred',
      from: 'pot',
      to: 'p2',
      amount: 450,
      reason: 'pot',
    };
    expect(humanizeEvent(potEvent, theme, view)).toBe(
      'Bob incassa € 450 dal piatto del Parcheggio Gratuito.',
    );

    const cardEvent: GameEvent = {
      seq: 1,
      type: 'MoneyTransferred',
      from: 'bank',
      to: 'p1',
      amount: 100,
      reason: 'card',
    };
    expect(humanizeEvent(cardEvent, theme, view)).toContain('Alice riceve € 100 dalla banca');

    for (const method of ['fine', 'card', 'doubles', 'thirdFail'] as const) {
      const release: GameEvent = { seq: 1, type: 'JailRelease', playerId: 'p1', method };
      expect(humanizeEvent(release, theme, view)).toContain('Alice');
    }
    for (const reason of ['goto', 'card', 'doubles'] as const) {
      const jailed: GameEvent = { seq: 1, type: 'Jailed', playerId: 'p1', reason };
      expect(humanizeEvent(jailed, theme, view)).toContain('Alice');
    }
    const noWinner: GameEvent = {
      seq: 1,
      type: 'AuctionEnded',
      spaceIndex: 3,
      winnerId: null,
      amount: 0,
    };
    expect(humanizeEvent(noWinner, theme, view)).toContain('resta alla banca');

    const aloneCard: GameEvent = {
      seq: 1,
      type: 'CardRevealed',
      playerId: 'p1',
      deck: 'community',
      cardId: 'cc-07',
      text: '',
      effect: { type: 'jailFree' },
    };
    expect(humanizeEvent(aloneCard, theme, view)).toContain('cc-07');
  });
});
