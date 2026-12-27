import { TOKEN_IDS } from '@monopoly/protocol';
import type {
  GameEvent,
  GameState,
  PlayerState,
  PropertyState,
  RoomOptions,
  Theme,
} from '@monopoly/protocol';
import { emit } from './internal';
import { hashSeed, randomIndex, shuffleWithRng } from './rng';
import { validateTheme } from './theme';
import type { CreateGameInput } from './types';

/**
 * Crea una nuova partita deterministica.
 * - Mescola i mazzi (chance poi community) con il PRNG derivato dal seed.
 * - Sceglie il giocatore iniziale con lo stesso PRNG (dopo i mescolamenti).
 * - Emette GameStarted + TurnStarted con seq 1 e 2.
 */
export function createGame(input: CreateGameInput): { state: GameState; events: GameEvent[] } {
  if (!input || typeof input !== 'object') {
    throw new Error('createGame: input mancante');
  }
  const { gameId, theme, options, players, seed } = input;

  if (!theme) throw new Error('createGame: tema mancante');
  const themeErrors = validateTheme(theme);
  if (themeErrors.length > 0) {
    throw new Error(`createGame: tema non valido: ${themeErrors.join('; ')}`);
  }

  if (!options || typeof options !== 'object') {
    throw new Error('createGame: options mancanti');
  }
  if (options.themeId !== undefined && options.themeId !== theme.id) {
    throw new Error(`createGame: options.themeId '${String(options.themeId)}' non corrisponde al tema '${theme.id}'`);
  }
  if (typeof options.startingCash !== 'number' || !Number.isInteger(options.startingCash) || options.startingCash < 0) {
    throw new Error('createGame: options.startingCash deve essere un intero >= 0');
  }
  if (
    options.auctionStartBid !== undefined &&
    (typeof options.auctionStartBid !== 'number' || !Number.isInteger(options.auctionStartBid) || options.auctionStartBid < 0)
  ) {
    throw new Error('createGame: options.auctionStartBid deve essere un intero >= 0');
  }
  if (
    options.auctionMinIncrement !== undefined &&
    (typeof options.auctionMinIncrement !== 'number' ||
      !Number.isInteger(options.auctionMinIncrement) ||
      options.auctionMinIncrement < 1)
  ) {
    throw new Error('createGame: options.auctionMinIncrement deve essere un intero >= 1');
  }
  if (options.buildWithoutMonopoly !== undefined && typeof options.buildWithoutMonopoly !== 'boolean') {
    throw new Error('createGame: options.buildWithoutMonopoly deve essere un booleano');
  }
  for (const key of ['timeLimitMinutes', 'turnLimit'] as const) {
    const value = options[key];
    if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
      throw new Error(`createGame: options.${key} deve essere un intero >= 0`);
    }
  }
  if (typeof seed !== 'string') {
    throw new Error('createGame: seed deve essere una stringa');
  }
  if (typeof gameId !== 'string' || gameId.length === 0) {
    throw new Error('createGame: gameId mancante');
  }

  if (!Array.isArray(players)) throw new Error('createGame: players deve essere un array');
  if (players.length < 2 || players.length > 8) {
    throw new Error(`createGame: numero giocatori non valido (${players.length}): attesi 2..8`);
  }

  const themeTokenIds = new Set(theme.tokens.map((t) => t.id));
  const seenIds = new Set<string>();
  const seenTokens = new Set<string>();
  players.forEach((p, i) => {
    if (!p || typeof p !== 'object') throw new Error(`createGame: giocatore ${i} non valido`);
    if (typeof p.id !== 'string' || p.id.length === 0) {
      throw new Error(`createGame: giocatore ${i} senza id valido`);
    }
    if (seenIds.has(p.id)) throw new Error(`createGame: id giocatore duplicato '${p.id}'`);
    seenIds.add(p.id);
    if (typeof p.tokenId !== 'string' || !(TOKEN_IDS as readonly string[]).includes(p.tokenId)) {
      throw new Error(`createGame: token non valido '${String(p.tokenId)}' per il giocatore '${p.id}'`);
    }
    if (!themeTokenIds.has(p.tokenId)) {
      throw new Error(`createGame: token '${p.tokenId}' assente nel tema`);
    }
    if (seenTokens.has(p.tokenId)) {
      throw new Error(`createGame: token duplicato '${p.tokenId}'`);
    }
    seenTokens.add(p.tokenId);
    if (typeof p.name !== 'string') throw new Error(`createGame: nome non valido per il giocatore '${p.id}'`);
    if (typeof p.color !== 'string') throw new Error(`createGame: colore non valido per il giocatore '${p.id}'`);
  });

  const opts: RoomOptions = {
    themeId: theme.id,
    startingCash: options.startingCash,
    auction: Boolean(options.auction),
    freeParkingJackpot: Boolean(options.freeParkingJackpot),
    doubleGoSalary: Boolean(options.doubleGoSalary),
    unlimitedBuildings: Boolean(options.unlimitedBuildings),
    buildWithoutMonopoly: options.buildWithoutMonopoly ?? false,
    turnTimerSeconds: options.turnTimerSeconds ?? 0,
    auctionStartBid: options.auctionStartBid ?? 10,
    auctionMinIncrement: options.auctionMinIncrement ?? 1,
    timeLimitMinutes: options.timeLimitMinutes ?? 0,
    turnLimit: options.turnLimit ?? 0,
  };

  let rngState = hashSeed(seed);
  const chanceIds = theme.cards.chance.map((c) => c.id);
  const communityIds = theme.cards.community.map((c) => c.id);
  const shuffledChance = shuffleWithRng(chanceIds, rngState);
  rngState = shuffledChance.state;
  const shuffledCommunity = shuffleWithRng(communityIds, rngState);
  rngState = shuffledCommunity.state;
  const starting = randomIndex(rngState, players.length);
  rngState = starting.state;

  const playerStates: PlayerState[] = players.map((p, seat) => ({
    id: p.id,
    name: p.name,
    tokenId: p.tokenId,
    color: p.color,
    seat,
    cash: opts.startingCash,
    position: 0,
    inJail: false,
    jailTurns: 0,
    jailCards: { chance: 0, community: 0 },
    bankrupt: false,
  }));

  const properties: Record<number, PropertyState> = {};
  for (const space of theme.spaces) {
    if (space.deed) {
      properties[space.index] = { owner: null, houses: 0, mortgaged: false };
    }
  }

  const startingPlayer = playerStates[starting.index];

  const state: GameState = {
    gameId,
    themeId: theme.id,
    options: opts,
    players: playerStates,
    properties,
    phase: 'awaiting_roll',
    activePlayerId: startingPlayer.id,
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
    decks: { chance: shuffledChance.items, community: shuffledCommunity.items },
    winnerId: null,
    seq: 0,
    rngState,
    nextTradeSeq: 1,
    stats: { worth: [{ turn: 0, values: playerStates.map(() => opts.startingCash) }], rent: {}, topRent: null },
    resume: null,
    debtQueue: [],
  };

  const events: GameEvent[] = [];
  emit(state, events, {
    type: 'GameStarted',
    playerIds: state.players.map((p) => p.id),
    startingPlayerId: startingPlayer.id,
    themeId: theme.id,
    options: { ...opts },
  });
  emit(state, events, {
    type: 'TurnStarted',
    playerId: startingPlayer.id,
    turnNumber: 1,
    rollAgain: false,
    inJail: false,
  });

  return { state, events };
}
