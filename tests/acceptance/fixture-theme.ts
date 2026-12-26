import {
  TOKEN_IDS,
  type CardEffect,
  type ColorGroupId,
  type DeckId,
  type GameCard,
  type Theme,
  type ThemeGroup,
  type ThemeSpace,
  type TokenDef,
} from '@monopoly/protocol';

/**
 * Tema sintetico conforme al contratto (docs/contracts/architecture.md §1).
 * Riproduce la disposizione classica (40 caselle, 22 strade, 4 stazioni,
 * 2 società, 16+16 carte) con valori realistici, così la suite di
 * accettazione non dipende dai temi reali di A1/A2.
 */

const street = (
  index: number,
  name: string,
  group: ColorGroupId,
  price: number,
  rent: [number, number, number, number, number, number],
  houseCost: number,
  mortgage: number,
): ThemeSpace => ({
  index,
  type: 'street',
  name,
  group,
  deed: { kind: 'street', price, rent, houseCost, mortgage },
});

const station = (index: number, name: string): ThemeSpace => ({
  index,
  type: 'station',
  name,
  deed: { kind: 'station', price: 200, rent: [25, 50, 100, 200], mortgage: 100 },
});

const utility = (index: number, name: string): ThemeSpace => ({
  index,
  type: 'utility',
  name,
  deed: { kind: 'utility', price: 150, multipliers: [4, 10], mortgage: 75 },
});

const plain = (
  index: number,
  type: ThemeSpace['type'],
  name: string,
  extra: Partial<ThemeSpace> = {},
): ThemeSpace => ({ index, type, name, ...extra });

const spaces: ThemeSpace[] = [
  plain(0, 'go', 'VIA!', { shortName: 'VIA' }),
  street(1, 'Vicolo Corto', 'brown', 60, [2, 10, 30, 90, 160, 250], 50, 30),
  plain(2, 'community', 'Imprevisti', { deck: 'community' }),
  street(3, 'Vicolo Stretto', 'brown', 60, [4, 20, 60, 180, 320, 450], 50, 30),
  plain(4, 'tax', 'Tassa patrimoniale', { taxAmount: 200 }),
  station(5, 'Stazione Sud'),
  street(6, 'Bastioni Gran Sasso', 'lightblue', 100, [6, 30, 90, 270, 400, 550], 50, 50),
  plain(7, 'chance', 'Probabilità', { deck: 'chance' }),
  street(8, 'Viale Monterosa', 'lightblue', 100, [6, 30, 90, 270, 400, 550], 50, 50),
  street(9, 'Viale Vesuvio', 'lightblue', 120, [8, 40, 100, 300, 450, 600], 50, 60),
  plain(10, 'jail', 'In prigione! / In visita', { shortName: 'Prigione' }),
  street(11, 'Via Marco Polo', 'pink', 140, [10, 50, 150, 450, 625, 750], 100, 70),
  utility(12, 'Società Elettrica'),
  street(13, 'Corso Ateneo', 'pink', 140, [10, 50, 150, 450, 625, 750], 100, 70),
  street(14, 'Piazza Università', 'pink', 160, [12, 60, 180, 500, 700, 900], 100, 80),
  station(15, 'Stazione Ovest'),
  street(16, 'Via Giuseppe Verdi', 'orange', 180, [14, 70, 200, 550, 750, 950], 100, 90),
  plain(17, 'community', 'Imprevisti', { deck: 'community' }),
  street(18, 'Corso Raffaello', 'orange', 180, [14, 70, 200, 550, 750, 950], 100, 90),
  street(19, 'Piazza Dante', 'orange', 200, [16, 80, 220, 600, 800, 1000], 100, 100),
  plain(20, 'free', 'Parcheggio gratuito', { shortName: 'Parcheggio' }),
  street(21, 'Via Mazzini', 'red', 220, [18, 90, 250, 700, 875, 1050], 150, 110),
  plain(22, 'chance', 'Probabilità', { deck: 'chance' }),
  street(23, 'Corso Magellano', 'red', 220, [18, 90, 250, 700, 875, 1050], 150, 110),
  street(24, 'Largo Colombo', 'red', 240, [20, 100, 300, 750, 925, 1100], 150, 120),
  station(25, 'Stazione Nord'),
  street(26, 'Viale Costantino', 'yellow', 260, [22, 110, 330, 800, 975, 1150], 150, 130),
  street(27, 'Viale Traiano', 'yellow', 260, [22, 110, 330, 800, 975, 1150], 150, 130),
  utility(28, 'Società Acqua'),
  street(29, 'Piazza Savonarola', 'yellow', 280, [24, 120, 360, 850, 1025, 1200], 150, 140),
  plain(30, 'gotojail', 'Vai in prigione!', { shortName: 'Vai in prigione' }),
  street(31, 'Corso Vittorio Emanuele', 'green', 300, [26, 130, 390, 900, 1100, 1275], 200, 150),
  street(32, 'Via Roma', 'green', 300, [26, 130, 390, 900, 1100, 1275], 200, 150),
  plain(33, 'community', 'Imprevisti', { deck: 'community' }),
  street(34, 'Largo Augusto', 'green', 320, [28, 150, 450, 1000, 1200, 1400], 200, 160),
  station(35, 'Stazione Est'),
  plain(36, 'chance', 'Probabilità', { deck: 'chance' }),
  street(37, 'Corso Impero', 'darkblue', 350, [35, 175, 500, 1100, 1300, 1500], 200, 175),
  plain(38, 'tax', 'Tassa di lusso', { taxAmount: 100 }),
  street(39, 'Parco della Vittoria', 'darkblue', 400, [50, 200, 600, 1400, 1700, 2000], 200, 200),
];

const groups: Record<ColorGroupId, ThemeGroup> = {
  brown: { id: 'brown', name: 'Marroni', color: '#8b5a2b', textColor: '#ffffff' },
  lightblue: { id: 'lightblue', name: 'Azzurri', color: '#a6d8f0', textColor: '#1a1a1a' },
  pink: { id: 'pink', name: 'Rosa', color: '#d93a96', textColor: '#ffffff' },
  orange: { id: 'orange', name: 'Arancioni', color: '#f7941d', textColor: '#1a1a1a' },
  red: { id: 'red', name: 'Rossi', color: '#e5484d', textColor: '#ffffff' },
  yellow: { id: 'yellow', name: 'Gialli', color: '#f2d024', textColor: '#1a1a1a' },
  green: { id: 'green', name: 'Verdi', color: '#1f9d55', textColor: '#ffffff' },
  darkblue: { id: 'darkblue', name: 'Blu', color: '#2b5bd7', textColor: '#ffffff' },
};

const tokenNames: Record<(typeof TOKEN_IDS)[number], string> = {
  tophat: 'Cappello a cilindro',
  car: 'Automobile',
  dog: 'Cane',
  ship: 'Nave',
  boot: 'Stivale',
  thimble: 'Ditale',
  iron: 'Ferro da stiro',
  wheelbarrow: 'Carriola',
};

const tokens: TokenDef[] = TOKEN_IDS.map((id) => ({ id, name: tokenNames[id] }));

const card = (id: string, deck: DeckId, text: string, effect: CardEffect): GameCard => ({
  id,
  deck,
  text,
  effect,
});

export const CARD = {
  chance: {
    advanceGo: 'ch-01',
    advanceTo24: 'ch-02',
    advanceTo11NoGo: 'ch-03',
    advanceTo39: 'ch-04',
    nearestStation: 'ch-05',
    nearestUtility: 'ch-06',
    goBack3: 'ch-07',
    goToJail: 'ch-08',
    collect50: 'ch-09',
    pay15: 'ch-10',
    collectEach10: 'ch-11',
    payEach25: 'ch-12',
    repairs: 'ch-13',
    jailFree: 'ch-14',
    advanceToCommunity2: 'ch-15',
    collect100: 'ch-16',
  },
  community: {
    advanceGo: 'cc-01',
    goToJail: 'cc-02',
    collect200: 'cc-03',
    pay50: 'cc-04',
    collect100: 'cc-05',
    collect25: 'cc-06',
    pay100: 'cc-07',
    collectEach10: 'cc-08',
    payEach50: 'cc-09',
    repairs: 'cc-10',
    jailFree: 'cc-11',
    nearestStation: 'cc-12',
    nearestUtility: 'cc-13',
    goBack3: 'cc-14',
    advanceTo5: 'cc-15',
    collect50: 'cc-16',
  },
} as const;

const chanceCards: GameCard[] = [
  card(CARD.chance.advanceGo, 'chance', 'Avanzate fino al VIA! Riscuotete € 200.', { type: 'advance', to: 0 }),
  card(CARD.chance.advanceTo24, 'chance', 'Avanzate fino a Largo Colombo.', { type: 'advance', to: 24 }),
  card(
    CARD.chance.advanceTo11NoGo,
    'chance',
    'Avanzate fino a Via Marco Polo. Non riscuotete lo stipendio passando dal VIA.',
    { type: 'advance', to: 11, collectGo: false },
  ),
  card(CARD.chance.advanceTo39, 'chance', 'Avanzate fino a Parco della Vittoria.', { type: 'advance', to: 39 }),
  card(
    CARD.chance.nearestStation,
    'chance',
    "Andate avanti fino alla stazione più vicina. Se è di un altro giocatore pagate il doppio dell'affitto.",
    { type: 'advanceNearest', kind: 'station', rentMultiplier: 2 },
  ),
  card(
    CARD.chance.nearestUtility,
    'chance',
    'Andate avanti fino alla società più vicina. Se è di un altro giocatore pagate 10 volte il totale dei dadi.',
    { type: 'advanceNearest', kind: 'utility', rentMultiplier: 10 },
  ),
  card(CARD.chance.goBack3, 'chance', 'Tornate indietro di 3 caselle.', { type: 'goBack', steps: 3 }),
  card(
    CARD.chance.goToJail,
    'chance',
    'Andate in prigione! Non passate dal VIA e non riscuotete lo stipendio.',
    { type: 'goToJail' },
  ),
  card(CARD.chance.collect50, 'chance', 'La banca vi paga un dividendo di € 50.', { type: 'collect', amount: 50 }),
  card(CARD.chance.pay15, 'chance', 'Pagate € 15 di tassa di soggiorno.', { type: 'pay', amount: 15 }),
  card(CARD.chance.collectEach10, 'chance', 'Ricevete € 10 da ogni altro giocatore.', {
    type: 'collectEach',
    amount: 10,
  }),
  card(CARD.chance.payEach25, 'chance', 'Pagate € 25 a ogni altro giocatore.', { type: 'payEach', amount: 25 }),
  card(
    CARD.chance.repairs,
    'chance',
    'Riparazioni: pagate € 25 per ogni casa e € 100 per ogni albergo.',
    { type: 'repairs', perHouse: 25, perHotel: 100 },
  ),
  card(CARD.chance.jailFree, 'chance', 'Uscite di prigione gratuitamente. Conservate questa carta.', {
    type: 'jailFree',
  }),
  card(CARD.chance.advanceToCommunity2, 'chance', 'Avanzate fino a Imprevisti e pescate una carta.', {
    type: 'advance',
    to: 2,
  }),
  card(CARD.chance.collect100, 'chance', 'Vincete un premio di € 100.', { type: 'collect', amount: 100 }),
];

const communityCards: GameCard[] = [
  card(CARD.community.advanceGo, 'community', 'Avanzate fino al VIA! Riscuotete € 200.', { type: 'advance', to: 0 }),
  card(
    CARD.community.goToJail,
    'community',
    'Andate in prigione! Non passate dal VIA e non riscuotete lo stipendio.',
    { type: 'goToJail' },
  ),
  card(CARD.community.collect200, 'community', 'Errore in vostro favore: la banca vi paga € 200.', {
    type: 'collect',
    amount: 200,
  }),
  card(CARD.community.pay50, 'community', 'Spese mediche: pagate € 50.', { type: 'pay', amount: 50 }),
  card(CARD.community.collect100, 'community', 'Vendita di azioni: incassate € 100.', {
    type: 'collect',
    amount: 100,
  }),
  card(CARD.community.collect25, 'community', 'Rimborso fiscale: incassate € 25.', {
    type: 'collect',
    amount: 25,
  }),
  card(CARD.community.pay100, 'community', 'Spese scolastiche: pagate € 100.', { type: 'pay', amount: 100 }),
  card(CARD.community.collectEach10, 'community', 'Ricevete € 10 da ogni altro giocatore.', {
    type: 'collectEach',
    amount: 10,
  }),
  card(CARD.community.payEach50, 'community', 'Pagate € 50 a ogni altro giocatore.', { type: 'payEach', amount: 50 }),
  card(
    CARD.community.repairs,
    'community',
    'Lavori di riparazione: pagate € 40 per casa e € 115 per albergo.',
    { type: 'repairs', perHouse: 40, perHotel: 115 },
  ),
  card(CARD.community.jailFree, 'community', 'Uscite di prigione gratuitamente. Conservate questa carta.', {
    type: 'jailFree',
  }),
  card(
    CARD.community.nearestStation,
    'community',
    "Andate fino alla stazione più vicina. Se è di un altro giocatore pagate il doppio dell'affitto.",
    { type: 'advanceNearest', kind: 'station', rentMultiplier: 2 },
  ),
  card(
    CARD.community.nearestUtility,
    'community',
    'Andate fino alla società più vicina. Se è di un altro giocatore pagate 10 volte il totale dei dadi.',
    { type: 'advanceNearest', kind: 'utility', rentMultiplier: 10 },
  ),
  card(CARD.community.goBack3, 'community', 'Tornate indietro di 3 caselle.', { type: 'goBack', steps: 3 }),
  card(CARD.community.advanceTo5, 'community', 'Avanzate fino alla Stazione Sud.', { type: 'advance', to: 5 }),
  card(CARD.community.collect50, 'community', 'Concorso: incassate € 50.', { type: 'collect', amount: 50 }),
];

export const fixtureTheme: Theme = {
  id: 'classic',
  name: 'Fixture Classico',
  subtitle: 'Tema sintetico per test di accettazione',
  spaces,
  cards: { chance: chanceCards, community: communityCards },
  groups,
  tokens,
  banknotes: [
    { value: 1, color: '#f5f0e1', accent: '#2f5d3a' },
    { value: 5, color: '#f7d6c4', accent: '#8c3b2a' },
    { value: 10, color: '#d6e4f7', accent: '#1f4e8c' },
    { value: 20, color: '#d9f2d9', accent: '#2f6b33' },
    { value: 50, color: '#f3d9f0', accent: '#7b2d8e' },
    { value: 100, color: '#f7e7b0', accent: '#7a5a00' },
    { value: 500, color: '#cfe9e5', accent: '#0f5f5a' },
  ],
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
    palette: {
      board: '#d9e5d6',
      tile: '#eef3eb',
      ink: '#16231c',
      accent: '#c62828',
      ribbon: '#c62828',
    },
    centerTitle: 'MONOPOLY',
    centerSubtitle: 'Fixture Classico',
    cardBackMark: 'MONOPOLY',
    disclaimer:
      'Progetto fan privato non commerciale, non affiliato né sponsorizzato da Hasbro. MONOPOLY è un marchio registrato di Hasbro.',
    credit: 'Fixture di test A4',
  },
};

export type FixtureCardId =
  | (typeof CARD.chance)[keyof typeof CARD.chance]
  | (typeof CARD.community)[keyof typeof CARD.community];
