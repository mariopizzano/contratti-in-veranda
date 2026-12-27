/**
 * @monopoly/protocol — contratti condivisi tra motore, server e web.
 *
 * REGOLA D'ORO: questo pacchetto è il contratto congelato dell'Ondata 0.
 * Ogni modifica va concordata con il lead: tutti gli agenti dipendono da questi tipi.
 */

/* -------------------------------------------------------------------------- */
/*                               Identità e temi                              */
/* -------------------------------------------------------------------------- */

export type ThemeId = 'classic' | 'cc';
export type PlayerId = string;
export type DeckId = 'chance' | 'community';

export const TOKEN_IDS = [
  'tophat',
  'car',
  'dog',
  'ship',
  'boot',
  'thimble',
  'iron',
  'wheelbarrow',
] as const;
export type TokenId = (typeof TOKEN_IDS)[number];

export const PLAYER_COLORS = [
  '#e5484d',
  '#3e8ef7',
  '#f5a524',
  '#30a46c',
  '#8e4ec6',
  '#e93d82',
  '#12a594',
  '#f76808',
] as const;

export type ColorGroupId =
  | 'brown'
  | 'lightblue'
  | 'pink'
  | 'orange'
  | 'red'
  | 'yellow'
  | 'green'
  | 'darkblue';

export const COLOR_GROUP_IDS: ColorGroupId[] = [
  'brown',
  'lightblue',
  'pink',
  'orange',
  'red',
  'yellow',
  'green',
  'darkblue',
];

/* -------------------------------------------------------------------------- */
/*                             Dati del tema (Theme)                          */
/* -------------------------------------------------------------------------- */

export interface StreetDeed {
  kind: 'street';
  price: number;
  /** [solo terreno, 1 casa, 2 case, 3 case, 4 case, albergo] */
  rent: [number, number, number, number, number, number];
  houseCost: number;
  mortgage: number;
}

export interface StationDeed {
  kind: 'station';
  price: number;
  /** [1 stazione, 2 stazioni, 3 stazioni, 4 stazioni] */
  rent: [number, number, number, number];
  mortgage: number;
}

export interface UtilityDeed {
  kind: 'utility';
  price: number;
  /** [1 società, 2 società] — moltiplicatori del totale dei dadi */
  multipliers: [number, number];
  mortgage: number;
}

export type Deed = StreetDeed | StationDeed | UtilityDeed;

export type SpaceType =
  | 'go'
  | 'street'
  | 'community'
  | 'tax'
  | 'station'
  | 'chance'
  | 'jail'
  | 'utility'
  | 'free'
  | 'gotojail';

export interface ThemeSpace {
  /** Posizione 0..39 sul tabellone (0 = VIA, 10 = prigione, 20 = parcheggio, 30 = vai in prigione) */
  index: number;
  type: SpaceType;
  /** Nome completo mostrato in HUD e contratti */
  name: string;
  /** Nome breve per la casella 3D */
  shortName?: string;
  group?: ColorGroupId;
  deed?: Deed;
  /** Solo per type === 'tax' */
  taxAmount?: number;
  /** Solo per type === 'chance' | 'community' */
  deck?: DeckId;
}

export type CardEffect =
  | { type: 'advance'; to: number; collectGo?: boolean }
  | {
      type: 'advanceNearest';
      kind: 'station' | 'utility';
      /** Moltiplicatore dell'affitto: 2 per le stazioni, 10 per le società (dado extra) */
      rentMultiplier: number;
    }
  | { type: 'goBack'; steps: number }
  | { type: 'goToJail' }
  | { type: 'collect'; amount: number }
  | { type: 'pay'; amount: number }
  | { type: 'collectEach'; amount: number }
  | { type: 'payEach'; amount: number }
  | { type: 'repairs'; perHouse: number; perHotel: number }
  | { type: 'jailFree' };

export interface GameCard {
  id: string;
  deck: DeckId;
  text: string;
  effect: CardEffect;
}

export interface ThemeGroup {
  id: ColorGroupId;
  name: string;
  /** Colore pieno per casella e contratto */
  color: string;
  /** Testo leggibile sopra il colore */
  textColor: string;
}

export interface TokenDef {
  id: TokenId;
  name: string;
}

export interface BanknoteDef {
  value: number;
  color: string;
  accent: string;
}

export interface ThemeLabels {
  currency: string;
  go: string;
  jail: string;
  justVisiting: string;
  freeParking: string;
  goToJail: string;
  chance: string;
  communityChest: string;
  incomeTax: string;
  luxuryTax: string;
  station: string;
  utility: string;
  salary: string;
}

export interface ThemeArt {
  palette: {
    board: string;
    tile: string;
    ink: string;
    accent: string;
    ribbon: string;
  };
  /** Testo del logo/centro tabellone */
  centerTitle: string;
  centerSubtitle?: string;
  /** Testo del dorso delle carte */
  cardBackMark: string;
  /** Disclaimer mostrato a fondo pagina */
  disclaimer: string;
  /** Credito mostrato nel footer / credits */
  credit?: string;
}

export interface Theme {
  id: ThemeId;
  name: string;
  subtitle?: string;
  spaces: ThemeSpace[]; // sempre 40, in ordine 0..39
  cards: Record<DeckId, GameCard[]>;
  groups: Record<ColorGroupId, ThemeGroup>;
  tokens: TokenDef[];
  banknotes: BanknoteDef[];
  labels: ThemeLabels;
  art: ThemeArt;
}

/* -------------------------------------------------------------------------- */
/*                               Opzioni partita                              */
/* -------------------------------------------------------------------------- */

export interface RoomOptions {
  themeId: ThemeId;
  /** Capitale iniziale per giocatore (default 1500) */
  startingCash: number;
  /** Se false, chi rifiuta una proprietà la lascia alla banca (house rule) */
  auction: boolean;
  /** Tasse, multe e pagamenti a banca finiscono nel piatto del Parcheggio Gratuito */
  freeParkingJackpot: boolean;
  /** Stipendio doppio (M400) quando si atterra esattamente sul VIA */
  doubleGoSalary: boolean;
  /** Se true la banca ha case/alberghi illimitati */
  unlimitedBuildings: boolean;
  /**
   * Variante locale (default false): permette di costruire case/alberghi anche senza possedere
   * tutte le strade del gruppo. Edificazione/vendita restano uniformi tra le strade del gruppo
   * possedute dal giocatore e non si costruisce se una delle sue strade del gruppo è ipotecata.
   */
  buildWithoutMonopoly: boolean;
  /** 0 = nessun timer. Altrimenti secondi per decisioni (acquisto, asta, carta) */
  turnTimerSeconds: number;
  auctionStartBid: number;
  auctionMinIncrement: number;
  /** Durata in minuti (0 = nessun limite). Allo scadere si finisce il turno e vince il patrimonio più alto. */
  timeLimitMinutes?: number;
  /** Turni a testa (0 = nessun limite); poi vince il patrimonio più alto. */
  turnLimit?: number;
}

/** Pausa minima (ms) tra due offerte accettate dello stesso giocatore in un'asta. */
export const AUCTION_BID_COOLDOWN_MS = 2000;

/** Attesa minima (ms) prima che l'host possa continuare senza un giocatore offline. */
export const OFFLINE_REMOVE_MS = 60_000;

export interface RoomSettings extends RoomOptions {
  maxPlayers: number;
}

export const DEFAULT_ROOM_OPTIONS: RoomOptions = {
  themeId: 'classic',
  startingCash: 1500,
  auction: true,
  freeParkingJackpot: false,
  doubleGoSalary: false,
  unlimitedBuildings: false,
  buildWithoutMonopoly: false,
  turnTimerSeconds: 0,
  auctionStartBid: 10,
  auctionMinIncrement: 1,
  timeLimitMinutes: 0,
  turnLimit: 0,
};

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  ...DEFAULT_ROOM_OPTIONS,
  maxPlayers: 6,
};

/* -------------------------------------------------------------------------- */
/*                             Stato e viste di gioco                         */
/* -------------------------------------------------------------------------- */

export interface JailCards {
  chance: number;
  community: number;
}

export interface PlayerState {
  id: PlayerId;
  name: string;
  tokenId: TokenId;
  color: string;
  seat: number;
  cash: number;
  position: number;
  inJail: boolean;
  /** Tentativi falliti di uscire di prigione con i doppi (0..2) */
  jailTurns: number;
  jailCards: JailCards;
  bankrupt: boolean;
}

export interface PropertyState {
  owner: PlayerId | null;
  /** 0..4 case, 5 = albergo */
  houses: number;
  mortgaged: boolean;
}

export interface DiceRoll {
  dice: [number, number];
  total: number;
  doubles: boolean;
}

export interface PendingPurchaseState {
  spaceIndex: number;
  playerId: PlayerId;
  price: number;
}

export interface AuctionState {
  spaceIndex: number;
  highestBid: number;
  highestBidder: PlayerId | null;
  /** Giocatori che possono ancora offrire (non hanno passato) */
  activeBidders: PlayerId[];
  passed: PlayerId[];
  /** Offerta minima valida adesso */
  minBid: number;
}

export interface PendingCardState {
  playerId: PlayerId;
  deck: DeckId;
  cardId: string;
  text: string;
  effect: CardEffect;
}

/** Versione filtrata per il client: per chi non pesca, cardId/text/effect sono null. */
export interface PendingCardView {
  playerId: PlayerId;
  deck: DeckId;
  cardId: string | null;
  text: string | null;
  effect: CardEffect | null;
}

export type DebtReason = 'rent' | 'tax' | 'repairs' | 'card' | 'jailFine' | 'other';

export interface DebtState {
  debtorId: PlayerId;
  creditorId: PlayerId | 'bank';
  amount: number;
  reason: DebtReason;
  /** Solo per crediti verso la banca: true = il pagamento va nel piatto del Parcheggio Gratuito */
  toPot?: boolean;
}

/** Contesto interno da riprendere dopo il pagamento di un debito (non esposto nella view). */
export type ResumeContext =
  | { type: 'jailMove'; total: number }
  | { type: 'payEach'; recipients: PlayerId[]; amount: number };

export interface CardPaymentQueueItem {
  debtorId: PlayerId;
  creditorId: PlayerId;
  amount: number;
}

export interface TradeBundle {
  cash: number;
  propertyIds: number[];
  jailCards: number;
}

export interface TradeOffer {
  id: string;
  fromPlayerId: PlayerId;
  toPlayerId: PlayerId;
  give: TradeBundle;
  receive: TradeBundle;
}

export type GamePhase =
  | 'awaiting_roll'
  | 'awaiting_end_turn'
  | 'pending_purchase'
  | 'auction'
  | 'pending_card'
  | 'pending_debt'
  | 'game_over';

/**
 * Stato completo lato server. NON inviare mai questo oggetto al client:
 * contiene seed, ordine dei mazzi e la carta pendente in chiaro.
 */
export interface GameState {
  gameId: string;
  themeId: ThemeId;
  options: RoomOptions;
  players: PlayerState[];
  properties: Record<number, PropertyState>;
  phase: GamePhase;
  activePlayerId: PlayerId;
  turnNumber: number;
  doublesCount: number;
  lastRoll: DiceRoll | null;
  /** true quando l'activePlayerId sta rollando di nuovo per un doppio */
  rollAgain: boolean;
  pendingPurchase: PendingPurchaseState | null;
  auction: AuctionState | null;
  pendingCard: PendingCardState | null;
  debt: DebtState | null;
  trades: TradeOffer[];
  pot: number;
  /** Scorte della banca (case e alberghi) */
  buildings: { houses: number; hotels: number };
  /** Id delle carte ancora nel mazzo, in ordine (indice 0 = prima carta) */
  decks: Record<DeckId, string[]>;
  winnerId: PlayerId | null;
  seq: number;
  /** Stato interno del PRNG (mulberry32). Non esporre al client. */
  rngState: number;
  nextTradeSeq: number;
  /** true = tempo scaduto: la partita finisce alla chiusura del turno in corso. */
  finalTurn?: boolean;
  /** Numeri per la schermata finale; nella vista compaiono solo a partita finita. */
  stats?: GameStats;
  /** Interni al motore, mai presenti in GameView. */
  resume?: ResumeContext | null;
  debtQueue?: CardPaymentQueueItem[];
}

export interface GameStats {
  /** Patrimonio di ogni giocatore (nell'ordine di `players`) alla fine dei turni. */
  worth: Array<{ turn: number; values: number[] }>;
  /** Affitti chiesti da ogni casella. */
  rent: Record<number, number>;
  topRent: { spaceIndex: number; payerId: PlayerId; ownerId: PlayerId; amount: number } | null;
}

/** Vista filtrata e sicura per un singolo giocatore. */
export interface GameView {
  gameId: string;
  themeId: ThemeId;
  options: RoomOptions;
  players: PlayerState[];
  properties: Record<number, PropertyState>;
  phase: GamePhase;
  activePlayerId: PlayerId;
  turnNumber: number;
  doublesCount: number;
  lastRoll: DiceRoll | null;
  rollAgain: boolean;
  pendingPurchase: PendingPurchaseState | null;
  auction: AuctionState | null;
  pendingCard: PendingCardView | null;
  debt: DebtState | null;
  trades: TradeOffer[];
  pot: number;
  buildings: { houses: number; hotels: number };
  winnerId: PlayerId | null;
  seq: number;
  finalTurn?: boolean;
  /** Solo a partita finita. */
  stats?: GameStats;
}

/* -------------------------------------------------------------------------- */
/*                                  Comandi                                   */
/* -------------------------------------------------------------------------- */

export type GameCommand =
  | { type: 'ROLL_DICE' }
  | { type: 'END_TURN' }
  | { type: 'BUY_PROPERTY' }
  | { type: 'DECLINE_PROPERTY' }
  | { type: 'PLACE_BID'; amount: number }
  | { type: 'PASS_BID' }
  | { type: 'RESOLVE_CARD' }
  | { type: 'PAY_DEBT' }
  | { type: 'DECLARE_BANKRUPTCY' }
  | { type: 'PAY_JAIL_FINE' }
  | { type: 'USE_JAIL_CARD'; deck?: DeckId }
  | { type: 'BUILD_HOUSE'; spaceIndex: number }
  | { type: 'SELL_HOUSE'; spaceIndex: number }
  | { type: 'MORTGAGE_PROPERTY'; spaceIndex: number }
  | { type: 'UNMORTGAGE_PROPERTY'; spaceIndex: number }
  | {
      type: 'PROPOSE_TRADE';
      toPlayerId: PlayerId;
      give: TradeBundle;
      receive: TradeBundle;
    }
  | { type: 'RESPOND_TRADE'; tradeId: string; accept: boolean }
  | { type: 'CANCEL_TRADE'; tradeId: string };

export type GameCommandType = GameCommand['type'];

/* -------------------------------------------------------------------------- */
/*                                   Eventi                                   */
/* -------------------------------------------------------------------------- */

export type MoneyParty = PlayerId | 'bank' | 'pot';

export type MoneyReason =
  | 'rent'
  | 'purchase'
  | 'auction'
  | 'tax'
  | 'jailFine'
  | 'card'
  | 'build'
  | 'sellBuilding'
  | 'mortgage'
  | 'unmortgage'
  | 'trade'
  | 'repairs'
  | 'pot'
  | 'debt'
  | 'other';

export type MoveReason = 'dice' | 'card' | 'jailRelease' | 'goBack' | 'goToJail';

export interface Standing {
  playerId: PlayerId;
  cash: number;
  netWorth: number;
}

interface EventBase {
  seq: number;
}

export interface GameStartedEvent extends EventBase {
  type: 'GameStarted';
  playerIds: PlayerId[];
  startingPlayerId: PlayerId;
  themeId: ThemeId;
  options: RoomOptions;
}

export interface TurnStartedEvent extends EventBase {
  type: 'TurnStarted';
  playerId: PlayerId;
  turnNumber: number;
  rollAgain: boolean;
  inJail: boolean;
}

export interface DiceRolledEvent extends EventBase {
  type: 'DiceRolled';
  playerId: PlayerId;
  dice: [number, number];
  total: number;
  doubles: boolean;
  /** true se il lancio serve a uscire di prigione (doppio o terzo tentativo) */
  inJail: boolean;
}

export interface TokenMovedEvent extends EventBase {
  type: 'TokenMoved';
  playerId: PlayerId;
  from: number;
  to: number;
  /** Caselle percorse in ordine (può includere il giro completo) */
  path: number[];
  passedGo: boolean;
  /** Stipendio accreditato insieme al movimento (0 se nessuno) */
  salary: number;
  reason: MoveReason;
}

export interface RentChargedEvent extends EventBase {
  type: 'RentCharged';
  payerId: PlayerId;
  ownerId: PlayerId;
  spaceIndex: number;
  amount: number;
  diceTotal?: number;
  multiplier?: number;
  fullGroup: boolean;
}

export interface MoneyTransferredEvent extends EventBase {
  type: 'MoneyTransferred';
  from: MoneyParty;
  to: MoneyParty;
  amount: number;
  reason: MoneyReason;
  spaceIndex?: number;
}

export interface PropertyOfferedEvent extends EventBase {
  type: 'PropertyOffered';
  playerId: PlayerId;
  spaceIndex: number;
  price: number;
}

export interface PropertyBoughtEvent extends EventBase {
  type: 'PropertyBought';
  playerId: PlayerId;
  spaceIndex: number;
  price: number;
  viaAuction: boolean;
}

/** Strumento amministrativo (console/host): tutte le strade di un gruppo passano a un giocatore. */
export interface PropertiesGrantedEvent extends EventBase {
  type: 'PropertiesGranted';
  playerId: PlayerId;
  group: ColorGroupId;
  spaceIndices: number[];
}

export interface AuctionStartedEvent extends EventBase {
  type: 'AuctionStarted';
  spaceIndex: number;
  minBid: number;
  bidders: PlayerId[];
}

export interface BidPlacedEvent extends EventBase {
  type: 'BidPlaced';
  playerId: PlayerId;
  amount: number;
  spaceIndex: number;
}

export interface BidPassedEvent extends EventBase {
  type: 'BidPassed';
  playerId: PlayerId;
  spaceIndex: number;
}

export interface AuctionEndedEvent extends EventBase {
  type: 'AuctionEnded';
  spaceIndex: number;
  winnerId: PlayerId | null;
  amount: number;
}

export interface CardDrawnEvent extends EventBase {
  type: 'CardDrawn';
  playerId: PlayerId;
  deck: DeckId;
}

/** EVENTO PRIVATO: inviato solo a playerId. Non includerlo nei log pubblici. */
export interface CardRevealedEvent extends EventBase {
  type: 'CardRevealed';
  playerId: PlayerId;
  deck: DeckId;
  cardId: string;
  text: string;
  effect: CardEffect;
}

export interface CardResolvedEvent extends EventBase {
  type: 'CardResolved';
  playerId: PlayerId;
  deck: DeckId;
  cardId: string;
  text: string;
  effect: CardEffect;
}

export interface CardDiceRolledEvent extends EventBase {
  type: 'CardDiceRolled';
  playerId: PlayerId;
  dice: [number, number];
  total: number;
}

export interface JailReleaseEvent extends EventBase {
  type: 'JailRelease';
  playerId: PlayerId;
  method: 'fine' | 'card' | 'doubles' | 'thirdFail';
}

export interface JailedEvent extends EventBase {
  type: 'Jailed';
  playerId: PlayerId;
  reason: 'goto' | 'card' | 'doubles';
}

export interface BuildingBuiltEvent extends EventBase {
  type: 'BuildingBuilt';
  playerId: PlayerId;
  spaceIndex: number;
  /** 1..4 case, 5 = albergo */
  level: 1 | 2 | 3 | 4 | 5;
}

export interface BuildingSoldEvent extends EventBase {
  type: 'BuildingSold';
  playerId: PlayerId;
  spaceIndex: number;
  /** Livello rimasto dopo la vendita (0..4) */
  level: 0 | 1 | 2 | 3 | 4;
  refund: number;
}

export interface PropertyMortgagedEvent extends EventBase {
  type: 'PropertyMortgaged';
  playerId: PlayerId;
  spaceIndex: number;
  amount: number;
}

export interface PropertyUnmortgagedEvent extends EventBase {
  type: 'PropertyUnmortgaged';
  playerId: PlayerId;
  spaceIndex: number;
  cost: number;
}

export interface RepairsAssessedEvent extends EventBase {
  type: 'RepairsAssessed';
  playerId: PlayerId;
  houses: number;
  hotels: number;
  amount: number;
}

export interface TradeProposedEvent extends EventBase {
  type: 'TradeProposed';
  tradeId: string;
  fromPlayerId: PlayerId;
  toPlayerId: PlayerId;
  give: TradeBundle;
  receive: TradeBundle;
}

export interface TradeAcceptedEvent extends EventBase {
  type: 'TradeAccepted';
  tradeId: string;
  fromPlayerId: PlayerId;
  toPlayerId: PlayerId;
}

export interface TradeDeclinedEvent extends EventBase {
  type: 'TradeDeclined';
  tradeId: string;
  fromPlayerId: PlayerId;
  toPlayerId: PlayerId;
}

export interface TradeCancelledEvent extends EventBase {
  type: 'TradeCancelled';
  tradeId: string;
  fromPlayerId: PlayerId;
  toPlayerId: PlayerId;
}

export interface DebtStartedEvent extends EventBase {
  type: 'DebtStarted';
  debtorId: PlayerId;
  creditorId: PlayerId | 'bank';
  amount: number;
  reason: DebtReason;
}

export interface DebtPaidEvent extends EventBase {
  type: 'DebtPaid';
  debtorId: PlayerId;
  creditorId: PlayerId | 'bank';
  amount: number;
}

export interface BankruptEvent extends EventBase {
  type: 'Bankrupt';
  playerId: PlayerId;
  creditorId: PlayerId | 'bank';
  /** true = ha lasciato la partita (ritiro o esclusione perché offline), non è fallito per debiti */
  withdrawn?: boolean;
}

export interface TurnEndedEvent extends EventBase {
  type: 'TurnEnded';
  playerId: PlayerId;
  nextPlayerId: PlayerId;
}

export interface GameEndedEvent extends EventBase {
  type: 'GameEnded';
  winnerId: PlayerId;
  standings: Standing[];
  /** true = finita per tempo o turni, non per bancarotta */
  byLimit?: boolean;
}

/** Il tempo della partita è scaduto: quello in corso è l'ultimo turno. */
export interface TimeExpiredEvent extends EventBase {
  type: 'TimeExpired';
}

export type GameEvent =
  | GameStartedEvent
  | TurnStartedEvent
  | DiceRolledEvent
  | TokenMovedEvent
  | RentChargedEvent
  | MoneyTransferredEvent
  | PropertyOfferedEvent
  | PropertyBoughtEvent
  | PropertiesGrantedEvent
  | AuctionStartedEvent
  | BidPlacedEvent
  | BidPassedEvent
  | AuctionEndedEvent
  | CardDrawnEvent
  | CardRevealedEvent
  | CardResolvedEvent
  | CardDiceRolledEvent
  | JailReleaseEvent
  | JailedEvent
  | BuildingBuiltEvent
  | BuildingSoldEvent
  | PropertyMortgagedEvent
  | PropertyUnmortgagedEvent
  | RepairsAssessedEvent
  | TradeProposedEvent
  | TradeAcceptedEvent
  | TradeDeclinedEvent
  | TradeCancelledEvent
  | DebtStartedEvent
  | DebtPaidEvent
  | BankruptEvent
  | TurnEndedEvent
  | TimeExpiredEvent
  | GameEndedEvent;

export type GameEventType = GameEvent['type'];

/* -------------------------------------------------------------------------- */
/*                            Stanze e sessione web                           */
/* -------------------------------------------------------------------------- */

export type RoomStatus = 'lobby' | 'playing' | 'finished';

export interface RoomPlayer {
  id: PlayerId;
  name: string;
  tokenId: TokenId | null;
  color: string;
  isHost: boolean;
  ready: boolean;
  connected: boolean;
  isGuest: boolean;
  /** Solo per chi è offline in partita: ms prima che l'host possa continuare senza di lui (0 = già ora). */
  removableInMs?: number;
  /** Giocatore controllato dal computer, aggiunto in lobby. */
  isBot?: boolean;
  /** Un bot sta giocando al posto di questa persona finché non rientra. */
  autopilot?: boolean;
}

/** Vista pubblica della stanza (game già filtrato per il destinatario). */
export interface RoomState {
  code: string;
  status: RoomStatus;
  hostId: PlayerId;
  settings: RoomSettings;
  players: RoomPlayer[];
  game: GameView | null;
  paused: boolean;
  createdAt: number;
  updatedAt: number;
  /** Partite a tempo: ms rimasti adesso e se l'orologio sta scorrendo. */
  clock?: { remainingMs: number; running: boolean };
}

/** Reazioni rapide; 'hop' e 'bump' muovono anche le pedine. */
export const REACTION_KINDS = ['clap', 'laugh', 'wow', 'cry', 'angry', 'hop', 'bump'] as const;
export type ReactionKind = (typeof REACTION_KINDS)[number];
/** Pausa minima (ms) tra due reazioni dello stesso giocatore. */
export const REACTION_COOLDOWN_MS = 1500;

export interface RoomReactInput {
  kind: ReactionKind;
  /** Solo per 'bump': la pedina da far cadere. */
  targetId?: PlayerId;
}

export interface RoomReaction extends RoomReactInput {
  playerId: PlayerId;
}

export interface GameUpdatePayload {
  game: GameView;
  events: GameEvent[];
  /**
   * true = snapshot (ingresso in partita, riconnessione, nuova partita):
   * il client sincronizza la scena e usa events solo per il registro, senza animarli.
   */
  reset: boolean;
}

export interface AccountInfo {
  id: string;
  email: string;
  displayName: string | null;
  avatarUrl: string | null;
  provider: 'email' | 'google';
}

export interface SessionInfo {
  playerId: string;
  name: string;
  account: AccountInfo | null;
}

export interface MatchPlayerSummary {
  playerId: string;
  name: string;
  tokenId: TokenId;
  cash: number;
  netWorth: number;
  winner: boolean;
}

export interface MatchSummary {
  id: string;
  themeId: ThemeId;
  finishedAt: number;
  players: MatchPlayerSummary[];
}

export interface AccountStats {
  matches: number;
  wins: number;
  winRate: number;
  recentMatches: MatchSummary[];
}

/* -------------------------------------------------------------------------- */
/*                            Protocollo Socket.IO                            */
/* -------------------------------------------------------------------------- */

export interface AckOk<T = undefined> {
  ok: true;
  data: T;
}

export interface AckErr {
  ok: false;
  code: string;
  message: string;
}

export type Ack<T = undefined> = AckOk<T> | AckErr;

export interface RoomCreateInput {
  name: string;
  tokenId?: TokenId;
  settings?: Partial<RoomSettings>;
}

export interface RoomJoinInput {
  code: string;
  name?: string;
  tokenId?: TokenId;
}

export interface RoomUpdateSettingsInput {
  settings: Partial<RoomSettings>;
}

export interface RoomChooseTokenInput {
  tokenId: TokenId;
}

export interface RoomSetReadyInput {
  ready: boolean;
}

export interface RoomKickInput {
  playerId: PlayerId;
}

/** Il proprio id = ritiro; quello di un altro = l'host continua senza un giocatore offline. */
export interface GameWithdrawInput {
  playerId: PlayerId;
}

export interface RoomPauseInput {
  paused: boolean;
}

export interface GameCommandInput {
  command: GameCommand;
}

export interface ClientToServerEvents {
  'room:create': (input: RoomCreateInput, ack: (res: Ack<{ code: string }>) => void) => void;
  'room:join': (input: RoomJoinInput, ack: (res: Ack<{ code: string }>) => void) => void;
  'room:leave': (ack: (res: Ack) => void) => void;
  'room:updateSettings': (input: RoomUpdateSettingsInput, ack: (res: Ack) => void) => void;
  'room:chooseToken': (input: RoomChooseTokenInput, ack: (res: Ack) => void) => void;
  'room:setReady': (input: RoomSetReadyInput, ack: (res: Ack) => void) => void;
  'room:kickPlayer': (input: RoomKickInput, ack: (res: Ack) => void) => void;
  'room:startGame': (ack: (res: Ack) => void) => void;
  'room:returnToLobby': (ack: (res: Ack) => void) => void;
  'room:pause': (input: RoomPauseInput, ack: (res: Ack) => void) => void;
  /** Host in lobby: aggiunge un giocatore controllato dal computer. */
  'room:addBot': (ack: (res: Ack) => void) => void;
  /** Host in partita: un bot gioca al posto di un giocatore offline finché non rientra. */
  'room:setAutopilot': (input: GameWithdrawInput, ack: (res: Ack) => void) => void;
  'room:react': (input: RoomReactInput, ack: (res: Ack) => void) => void;
  'game:withdraw': (input: GameWithdrawInput, ack: (res: Ack) => void) => void;
  'game:command': (input: GameCommandInput, ack: (res: Ack) => void) => void;
  'session:updateName': (input: { name: string }, ack: (res: Ack<{ name: string }>) => void) => void;
}

export interface ServerToClientEvents {
  'room:update': (room: RoomState) => void;
  'game:update': (payload: GameUpdatePayload) => void;
  'room:reaction': (payload: RoomReaction) => void;
  'room:closed': (payload: { reason: string }) => void;
  'room:kicked': (payload: { reason: string }) => void;
  'room:error': (payload: { code: string; message: string }) => void;
}

/* -------------------------------------------------------------------------- */
/*                        API HTTP di sessione / account                      */
/* -------------------------------------------------------------------------- */

export const API = {
  health: '/api/health',
  me: '/api/me',
  updateMe: '/api/me',
  authMagicLink: '/api/auth/magic-link',
  authMagicVerify: '/api/auth/magic-link/verify',
  authGoogle: '/api/auth/google',
  authGoogleCallback: '/api/auth/google/callback',
  authLogout: '/api/auth/logout',
  accountStats: '/api/account/stats',
} as const;

/* -------------------------------------------------------------------------- */
/*                          Contratto scena 3D / regia                        */
/* -------------------------------------------------------------------------- */

export type QualityLevel = 'low' | 'medium' | 'high';
/**
 * Modalità camera, scelta localmente da ogni giocatore:
 * - 'overview' (default): tabellone intero sempre visibile, la regia non muove la camera;
 * - 'dynamic': tabellone intero sempre visibile, la regia può dare una leggera enfasi ruotando
 *   dentro il fit HUD-aware (mai primi piani);
 * - 'free': orbit/zoom liberi del giocatore, la regia non tocca la camera.
 */
export type CameraMode = 'overview' | 'dynamic' | 'free';
export type CameraPreset = 'overview' | 'myToken';
export type AnimationSpeed = 0 | 1 | 2; // 0 = istantaneo

/** Modale/prompt di fase che può essere mostrato solo quando la regia lo segnala pronto. */
export type PresentationModal = 'purchase' | 'auction' | 'card' | 'debt' | 'gameover';

/** Vista del tavolo scambio 3D in costruzione (derivata dallo stato locale dello store). */
export interface TradeDraftView {
  myId: PlayerId;
  targetId: PlayerId;
  givePropertyIds: number[];
  receivePropertyIds: number[];
  giveCash: number;
  receiveCash: number;
  giveJailCards: number;
  receiveJailCards: number;
}

/** Azioni emesse cliccando i contratti/oggetti del tavolo scambio 3D. */
export type TradeClickAction =
  | { type: 'toggleProperty'; side: 'give' | 'receive'; spaceIndex: number }
  | { type: 'setCash'; side: 'give' | 'receive'; amount: number }
  | { type: 'setJailCards'; side: 'give' | 'receive'; value: number };

/**
 * API imperativa che la scena 3D (A7) registra e la regia (A8) invoca.
 * Tutti i metodi async risolvono a fine animazione (o subito se speed = 0).
 */
export interface StageApi {
  /** Sincronizza lo stato visivo completo (ingresso, riconnessione, nuova partita). */
  sync(game: GameView): void;
  setQuality(quality: QualityLevel): void;
  setCameraMode(mode: CameraMode): void;
  setAnimationSpeed(speed: AnimationSpeed): void;
  /** 0 = nessun giocatore/partita (lobby), 1 = partita, 2 = fine partita */
  setSceneMode(mode: 'lobby' | 'playing' | 'gameover'): void;

  focusSpace(spaceIndex: number, durationMs?: number): Promise<void>;
  focusPlayer(playerId: string, durationMs?: number): Promise<void>;
  focusDice(durationMs?: number): Promise<void>;
  focusDeck(deck: DeckId, durationMs?: number): Promise<void>;
  focusCenter(durationMs?: number): Promise<void>;
  resetCamera(durationMs?: number): Promise<void>;

  /** Dadi vicino allo schermo che si agitano finché dura la pressione; false = rimessi a posto. */
  shakeDice(on: boolean): void;
  /** Zoom graduale della camera (fattore < 1 avvicina); passa alla camera libera. */
  zoomCamera(factor: number): void;
  /** Suoni dei dadi sincronizzati con l'animazione. */
  setDiceSoundHandler(handler: ((kind: 'shake' | 'land') => void) | null): void;
  rollDice(dice: [number, number], playerId: string, opts?: { inJail?: boolean }): Promise<void>;
  /** Sposta il token lungo path (caselle in ordine). Aggiorna la posizione visiva a fine animazione. */
  moveToken(playerId: string, path: number[], opts?: { salary?: number; reason?: MoveReason }): Promise<void>;
  /** Teletrasporto (es. vai in prigione, carte a lunga distanza). */
  teleportToken(playerId: string, to: number, opts?: { reason?: MoveReason }): Promise<void>;
  /** Dispetti tra pedine: saltello o caduta con rialzo. Ignorato se la pedina si sta già muovendo. */
  nudgeToken(playerId: string, kind: 'hop' | 'bump'): void;
  /** Rimuove il token (bancarotta). */
  vanishToken(playerId: string): Promise<void>;

  /** level 1..4 = casa, 5 = albergo. Fa cadere il modello sulla casella. */
  dropBuilding(spaceIndex: number, level: 1 | 2 | 3 | 4 | 5): Promise<void>;
  /** newLevel = livello rimasto dopo la vendita (0..4). */
  removeBuilding(spaceIndex: number, newLevel: 0 | 1 | 2 | 3 | 4): Promise<void>;

  /**
   * Pesca una carta dal mazzo: si solleva, vola verso la camera.
   * faceUp = true solo per chi pesca (cardId disponibile); per gli altri mostra il dorso.
   * La carta resta "in scena" fino a dismissCard().
   */
  presentCard(deck: DeckId, faceUp: boolean, cardId?: string | null): Promise<void>;
  dismissCard(): Promise<void>;

  /** Banconote animate dalla banca/piatto/giocatore al destinatario. */
  flyMoney(from: MoneyParty, to: MoneyParty, amount: number): Promise<void>;
  /** Contratto appena acquistato/vinto all'asta: si sposta di lato col timbro "Acquistato!". */
  showDeed(spaceIndex: number, playerId: string): Promise<void>;
  /** Coriandoli, camera ampia, celebrazione vincitore. */
  celebrate(winnerId: string): Promise<void>;

  /**
   * Presenta un contratto in modo persistente nello slot di lettura (acquisto/asta/consultazione).
   * Resta visibile fino a closeDeed() o presentCard().
   */
  openDeed(spaceIndex: number): Promise<void>;
  closeDeed(): Promise<void>;

  /**
   * Preset di camera richiesto esplicitamente dal giocatore (funziona anche in modalità free).
   * 'myToken' inquadra il proprio segnale; 'overview' torna alla vista completa.
   */
  userCameraPreset(preset: CameraPreset): Promise<void>;

  /** Tavolo scambio 3D: offerta selezionata, bozza in costruzione e click sui contratti. */
  setSelectedTrade(tradeId: string | null): void;
  setTradeDraft(draft: TradeDraftView | null): void;
  setTradeClickHandler(handler: ((action: TradeClickAction) => void) | null): void;
}

/** Callback opzionali con cui la regia sincronizza HUD, registro e risultato dadi. */
export interface PresentationCallbacks {
  /** Inizio di un batch di eventi da animare (l'HUD blocca i comandi). */
  onBusy?: () => void;
  /** Un evento è stato mostrato (per registro e annunci): arriva DOPO la sua animazione. */
  onEventPresented?: (event: GameEvent) => void;
  /** I dadi si sono fermati: solo ora l'HUD può mostrare il risultato. */
  onRollSettled?: (event: DiceRolledEvent | CardDiceRolledEvent) => void;
  /** Un prompt/modale di fase è pronto per essere mostrato. */
  onModalReady?: (modal: PresentationModal, seq: number) => void;
  /** La coda animazioni è vuota (nessun nuovo evento in arrivo). */
  onIdle?: (seq: number) => void;
}

export interface DirectorOptions {
  speed: AnimationSpeed;
  reducedMotion: boolean;
  muted: boolean;
  cameraMode: CameraMode;
  callbacks?: PresentationCallbacks;
  /** true se `playerId` è chi guarda lo schermo: la sua carta si chiude appena la conferma. */
  isViewer?: (playerId: PlayerId) => boolean;
}

export interface AnimationDirector {
  handleUpdate(payload: GameUpdatePayload): void;
  /** true se non ci sono animazioni in coda o in corso. */
  isIdle(): boolean;
  /** Attende che la coda si svuoti. */
  whenIdle(): Promise<void>;
  setSpeed(speed: AnimationSpeed): void;
  setReducedMotion(reduced: boolean): void;
  setMuted(muted: boolean): void;
  setCameraMode(mode: CameraMode): void;
  clear(): void;
  dispose(): void;
}
