import type {
  BanknoteDef,
  ColorGroupId,
  GameCard,
  StationDeed,
  StreetDeed,
  Theme,
  ThemeGroup,
  ThemeSpace,
  TokenDef,
  UtilityDeed,
} from '@monopoly/protocol';

/**
 * CC Edition — omaggio al vecchio torneo fan "Monopoly: CC Edition".
 *
 * I 28 contratti (22 strade, 4 Battle Ship, 2 società) e la disposizione sul
 * tabellone seguono la trascrizione fornita dal committente. Le regole sono
 * identiche a quelle del Monopoly Classico; cambiano solo nomi, grafica e
 * testi delle carte. Tutti gli importi sono espressi in € (numeri interi; formato
 * nei testi delle carte: `€ 200`, `€ 1.500`).
 *
 * Nota sul contratto: `ThemeSpace` non prevede un campo `icon`; l'icona della
 * casella di partenza è resa dal tipo `go` (con `shortName: 'VIA!'`).
 */

const streetDeed = (
  price: number,
  rent: [number, number, number, number, number, number],
  houseCost: number,
  mortgage: number,
): StreetDeed => ({
  kind: 'street',
  price,
  rent,
  houseCost,
  mortgage,
});

const stationDeed = (): StationDeed => ({
  kind: 'station',
  price: 200,
  rent: [25, 50, 100, 200],
  mortgage: 100,
});

const utilityDeed = (): UtilityDeed => ({
  kind: 'utility',
  price: 150,
  multipliers: [4, 10],
  mortgage: 75,
});

/* -------------------------------------------------------------------------- */
/*                                  Gruppi                                    */
/* -------------------------------------------------------------------------- */

/**
 * Colori distinti e leggibili: `textColor` è scelto per garantire contrasto AA
 * sul rispettivo `color` (pink e green sono leggermente più scuri rispetto ai
 * riferimenti di palette per superare 4.5:1 con testo bianco).
 */
const groups: Record<ColorGroupId, ThemeGroup> = {
  brown: { id: 'brown', name: 'Primi passi', color: '#8b5a2b', textColor: '#ffffff' },
  lightblue: { id: 'lightblue', name: 'Punteggi', color: '#7ec8e3', textColor: '#20162b' },
  pink: { id: 'pink', name: 'Opzioni di gioco', color: '#c7377a', textColor: '#ffffff' },
  orange: { id: 'orange', name: 'Comunicazione', color: '#f08a24', textColor: '#20162b' },
  red: { id: 'red', name: 'Tornei', color: '#d62828', textColor: '#ffffff' },
  yellow: { id: 'yellow', name: 'Supporto', color: '#f2c230', textColor: '#20162b' },
  green: { id: 'green', name: 'Community', color: '#1f824c', textColor: '#ffffff' },
  darkblue: { id: 'darkblue', name: 'Staff', color: '#2646a6', textColor: '#ffffff' },
};

/* -------------------------------------------------------------------------- */
/*                                  Caselle                                   */
/* -------------------------------------------------------------------------- */

const spaces: ThemeSpace[] = [
  { index: 0, type: 'go', name: 'VIA!', shortName: 'VIA!' },
  {
    index: 1,
    type: 'street',
    name: 'Propile',
    shortName: 'Propile',
    group: 'brown',
    deed: streetDeed(60, [2, 10, 30, 90, 160, 250], 50, 30),
  },
  { index: 2, type: 'community', name: 'Imprevisti', shortName: 'Imprevisti', deck: 'community' },
  {
    index: 3,
    type: 'street',
    name: 'Tomm',
    shortName: 'Tomm',
    group: 'brown',
    deed: streetDeed(60, [4, 20, 60, 180, 320, 450], 50, 30),
  },
  { index: 4, type: 'tax', name: 'Deadbeat Tax', shortName: 'Deadbeat Tax', taxAmount: 200 },
  { index: 5, type: 'station', name: 'Blue Battle Ship', shortName: 'Blue Ship', deed: stationDeed() },
  {
    index: 6,
    type: 'street',
    name: 'Score Board',
    shortName: 'Score Board',
    group: 'lightblue',
    deed: streetDeed(100, [6, 30, 90, 270, 400, 550], 50, 50),
  },
  { index: 7, type: 'chance', name: 'Probabilità', shortName: 'Probabilità', deck: 'chance' },
  {
    index: 8,
    type: 'street',
    name: 'Score',
    shortName: 'Score',
    group: 'lightblue',
    deed: streetDeed(100, [6, 30, 90, 270, 400, 550], 50, 50),
  },
  {
    index: 9,
    type: 'street',
    name: 'Feedback',
    shortName: 'Feedback',
    group: 'lightblue',
    deed: streetDeed(120, [8, 40, 100, 300, 450, 600], 50, 60),
  },
  { index: 10, type: 'jail', name: 'Multis', shortName: 'Multis' },
  {
    index: 11,
    type: 'street',
    name: 'Assassin',
    shortName: 'Assassin',
    group: 'pink',
    deed: streetDeed(140, [10, 50, 150, 450, 625, 750], 100, 70),
  },
  { index: 12, type: 'utility', name: 'Web Hosting', shortName: 'Web Hosting', deed: utilityDeed() },
  {
    index: 13,
    type: 'street',
    name: 'Terminator',
    shortName: 'Terminator',
    group: 'pink',
    deed: streetDeed(140, [10, 50, 150, 450, 625, 750], 100, 70),
  },
  {
    index: 14,
    type: 'street',
    name: 'Fog of War',
    shortName: 'Fog of War',
    group: 'pink',
    deed: streetDeed(160, [12, 60, 180, 500, 700, 900], 100, 80),
  },
  { index: 15, type: 'station', name: 'Orange Battle Ship', shortName: 'Orange Ship', deed: stationDeed() },
  {
    index: 16,
    type: 'street',
    name: 'Private Messaging',
    shortName: 'Private Msg',
    group: 'orange',
    deed: streetDeed(180, [14, 70, 200, 550, 750, 950], 100, 90),
  },
  { index: 17, type: 'community', name: 'Imprevisti', shortName: 'Imprevisti', deck: 'community' },
  {
    index: 18,
    type: 'street',
    name: 'Ignore List',
    shortName: 'Ignore List',
    group: 'orange',
    deed: streetDeed(180, [14, 70, 200, 550, 750, 950], 100, 90),
  },
  {
    index: 19,
    type: 'street',
    name: 'Account Name',
    shortName: 'Account',
    group: 'orange',
    deed: streetDeed(200, [16, 80, 220, 600, 800, 1000], 100, 100),
  },
  { index: 20, type: 'free', name: 'Freemium Parking', shortName: 'Freemium Park.' },
  {
    index: 21,
    type: 'street',
    name: 'Cartos',
    shortName: 'Cartos',
    group: 'red',
    deed: streetDeed(220, [18, 90, 250, 700, 875, 1050], 150, 110),
  },
  { index: 22, type: 'chance', name: 'Probabilità', shortName: 'Probabilità', deck: 'chance' },
  {
    index: 23,
    type: 'street',
    name: 'Tourney Directors',
    shortName: 'Tourney Dir.',
    group: 'red',
    deed: streetDeed(220, [18, 90, 250, 700, 875, 1050], 150, 110),
  },
  {
    index: 24,
    type: 'street',
    name: 'Hunters',
    shortName: 'Hunters',
    group: 'red',
    deed: streetDeed(240, [20, 100, 300, 750, 925, 1100], 150, 120),
  },
  { index: 25, type: 'station', name: 'Red Battle Ship', shortName: 'Red Ship', deed: stationDeed() },
  {
    index: 26,
    type: 'street',
    name: 'Help',
    shortName: 'Help',
    group: 'yellow',
    deed: streetDeed(260, [22, 110, 330, 800, 975, 1150], 150, 130),
  },
  {
    index: 27,
    type: 'street',
    name: 'Rules',
    shortName: 'Rules',
    group: 'yellow',
    deed: streetDeed(260, [22, 110, 330, 800, 975, 1150], 150, 130),
  },
  { index: 28, type: 'utility', name: 'Ads', shortName: 'Ads', deed: utilityDeed() },
  {
    index: 29,
    type: 'street',
    name: 'FAQ',
    shortName: 'FAQ',
    group: 'yellow',
    deed: streetDeed(280, [24, 120, 360, 850, 1025, 1200], 150, 140),
  },
  { index: 30, type: 'gotojail', name: 'Vai nei Multis!', shortName: 'Vai nei Multis!' },
  {
    index: 31,
    type: 'street',
    name: 'Map Foundry',
    shortName: 'Map Foundry',
    group: 'green',
    deed: streetDeed(300, [26, 130, 390, 900, 1100, 1275], 200, 150),
  },
  {
    index: 32,
    type: 'street',
    name: 'Flame Wars',
    shortName: 'Flame Wars',
    group: 'green',
    deed: streetDeed(300, [26, 130, 390, 900, 1100, 1275], 200, 150),
  },
  { index: 33, type: 'community', name: 'Imprevisti', shortName: 'Imprevisti', deck: 'community' },
  {
    index: 34,
    type: 'street',
    name: 'General Discussion',
    shortName: 'General Disc.',
    group: 'green',
    deed: streetDeed(320, [28, 150, 450, 1000, 1200, 1400], 200, 160),
  },
  { index: 35, type: 'station', name: 'Pink Battle Ship', shortName: 'Pink Ship', deed: stationDeed() },
  { index: 36, type: 'chance', name: 'Probabilità', shortName: 'Probabilità', deck: 'chance' },
  {
    index: 37,
    type: 'street',
    name: 'Mods',
    shortName: 'Mods',
    group: 'darkblue',
    deed: streetDeed(350, [35, 175, 500, 1100, 1300, 1500], 200, 175),
  },
  { index: 38, type: 'tax', name: 'Shop Purchase', shortName: 'Shop Purchase', taxAmount: 100 },
  {
    index: 39,
    type: 'street',
    name: 'Admins',
    shortName: 'Admins',
    group: 'darkblue',
    deed: streetDeed(400, [50, 200, 600, 1400, 1700, 2000], 200, 200),
  },
];

/* -------------------------------------------------------------------------- */
/*                                  Carte                                     */
/* -------------------------------------------------------------------------- */

/**
 * Probabilità: 16 carte, stessa distribuzione di effetti del Classico
 * (incluse due carte "avanza fino alla stazione più vicina"), testi riscritti
 * a tema community/CC. Gli importi sono in €.
 */
const chanceCards: GameCard[] = [
  {
    id: 'ch-01',
    deck: 'chance',
    text: 'Avanza fino al VIA! e ritira € 200.',
    effect: { type: 'advance', to: 0 },
  },
  {
    id: 'ch-02',
    deck: 'chance',
    text: 'Avanza fino a Hunters. Se passi dal VIA!, ritira € 200.',
    effect: { type: 'advance', to: 24 },
  },
  {
    id: 'ch-03',
    deck: 'chance',
    text: 'Avanza fino ad Assassin. Se passi dal VIA!, ritira € 200.',
    effect: { type: 'advance', to: 11 },
  },
  {
    id: 'ch-04',
    deck: 'chance',
    text: 'Avanza fino alla società più vicina (Web Hosting o Ads): se è di un altro giocatore, paga 10 volte il totale dei dadi.',
    effect: { type: 'advanceNearest', kind: 'utility', rentMultiplier: 10 },
  },
  {
    id: 'ch-05',
    deck: 'chance',
    text: 'Avanza fino alla Battle Ship più vicina: se è di un altro giocatore, paga il doppio dell’affitto.',
    effect: { type: 'advanceNearest', kind: 'station', rentMultiplier: 2 },
  },
  {
    id: 'ch-06',
    deck: 'chance',
    text: 'Il tuo suggerimento viene premiato: ritira € 50.',
    effect: { type: 'collect', amount: 50 },
  },
  {
    id: 'ch-07',
    deck: 'chance',
    text: 'Carta di immunità del torneo: esci dai Multis gratuitamente. Conservala finché ti serve.',
    effect: { type: 'jailFree' },
  },
  {
    id: 'ch-08',
    deck: 'chance',
    text: 'Torna indietro di 3 caselle.',
    effect: { type: 'goBack', steps: 3 },
  },
  {
    id: 'ch-09',
    deck: 'chance',
    text: 'Sei stato beccato come multi: vai nei Multis! Non ritiri lo stipendio.',
    effect: { type: 'goToJail' },
  },
  {
    id: 'ch-10',
    deck: 'chance',
    text: 'Riparazioni generali: paga € 25 per ogni casa e € 100 per ogni albergo.',
    effect: { type: 'repairs', perHouse: 25, perHotel: 100 },
  },
  {
    id: 'ch-11',
    deck: 'chance',
    text: 'Flood nel topic sbagliato: multa di € 15.',
    effect: { type: 'pay', amount: 15 },
  },
  {
    id: 'ch-12',
    deck: 'chance',
    text: 'Avanza fino alla Blue Battle Ship. Se passi dal VIA!, ritira € 200.',
    effect: { type: 'advance', to: 5 },
  },
  {
    id: 'ch-13',
    deck: 'chance',
    text: 'Avanza fino ad Admins. Se passi dal VIA!, ritira € 200.',
    effect: { type: 'advance', to: 39 },
  },
  {
    id: 'ch-14',
    deck: 'chance',
    text: 'Eletto Moderatore del Giorno: paga € 50 a ogni altro giocatore.',
    effect: { type: 'payEach', amount: 50 },
  },
  {
    id: 'ch-15',
    deck: 'chance',
    text: 'Vinci il torneo settimanale: ritira € 150.',
    effect: { type: 'collect', amount: 150 },
  },
  {
    id: 'ch-16',
    deck: 'chance',
    text: 'Avanza fino alla Battle Ship più vicina (Blue, Orange, Red o Pink): se è di un altro giocatore, paga il doppio dell’affitto.',
    effect: { type: 'advanceNearest', kind: 'station', rentMultiplier: 2 },
  },
];

/**
 * Imprevisti: 16 carte, stessa distribuzione di effetti del Classico
 * (compresi i tre "ritira € 100" e le multe da € 50, € 100 e € 150).
 */
const communityCards: GameCard[] = [
  {
    id: 'cc-01',
    deck: 'community',
    text: 'Taglia il traguardo: avanza fino al VIA! e ritira € 200.',
    effect: { type: 'advance', to: 0 },
  },
  {
    id: 'cc-02',
    deck: 'community',
    text: 'Vinci il contest: ritira € 200.',
    effect: { type: 'collect', amount: 200 },
  },
  {
    id: 'cc-03',
    deck: 'community',
    text: 'Quota di iscrizione al torneo: paga € 50.',
    effect: { type: 'pay', amount: 50 },
  },
  {
    id: 'cc-04',
    deck: 'community',
    text: 'Rimborso per l’hosting del server: ritira € 50.',
    effect: { type: 'collect', amount: 50 },
  },
  {
    id: 'cc-05',
    deck: 'community',
    text: 'Carta di immunità della community: esci dai Multis gratuitamente. Conservala finché ti serve.',
    effect: { type: 'jailFree' },
  },
  {
    id: 'cc-06',
    deck: 'community',
    text: 'Vai nei Multis! Non ritiri lo stipendio.',
    effect: { type: 'goToJail' },
  },
  {
    id: 'cc-07',
    deck: 'community',
    text: 'Rimborso per un bug segnalato: ritira € 100.',
    effect: { type: 'collect', amount: 100 },
  },
  {
    id: 'cc-08',
    deck: 'community',
    text: 'Rimborso fiscale: ritira € 20.',
    effect: { type: 'collect', amount: 20 },
  },
  {
    id: 'cc-09',
    deck: 'community',
    text: 'È il tuo anniversario sul forum: ogni altro giocatore ti regala € 10.',
    effect: { type: 'collectEach', amount: 10 },
  },
  {
    id: 'cc-10',
    deck: 'community',
    text: 'Un fondo del torneo è maturato: ritira € 100.',
    effect: { type: 'collect', amount: 100 },
  },
  {
    id: 'cc-11',
    deck: 'community',
    text: 'Upgrade del server: paga € 100.',
    effect: { type: 'pay', amount: 100 },
  },
  {
    id: 'cc-12',
    deck: 'community',
    text: 'Necropost in un topic archiviato: multa di € 150.',
    effect: { type: 'pay', amount: 150 },
  },
  {
    id: 'cc-13',
    deck: 'community',
    text: 'Consulenza per il Map Foundry: ritira € 25.',
    effect: { type: 'collect', amount: 25 },
  },
  {
    id: 'cc-14',
    deck: 'community',
    text: 'Riparazioni generali: paga € 40 per ogni casa e € 115 per ogni albergo.',
    effect: { type: 'repairs', perHouse: 40, perHotel: 115 },
  },
  {
    id: 'cc-15',
    deck: 'community',
    text: 'Menzione d’onore al contest di grafica: ritira € 10.',
    effect: { type: 'collect', amount: 10 },
  },
  {
    id: 'cc-16',
    deck: 'community',
    text: 'Erediti un account storico: ritira € 100.',
    effect: { type: 'collect', amount: 100 },
  },
];

/* -------------------------------------------------------------------------- */
/*                          Token, banconote, etichette                       */
/* -------------------------------------------------------------------------- */

const tokens: TokenDef[] = [
  { id: 'tophat', name: 'Cappello a cilindro' },
  { id: 'car', name: 'Automobile' },
  { id: 'dog', name: 'Cane' },
  { id: 'ship', name: 'Nave da guerra' },
  { id: 'boot', name: 'Stivale' },
  { id: 'thimble', name: 'Ditale' },
  { id: 'iron', name: 'Ferro da stiro' },
  { id: 'wheelbarrow', name: 'Carriola' },
];

/** Tagli e colori ispirati alle banconote classiche, con accento viola/oro del tema. */
const banknotes: BanknoteDef[] = [
  { value: 1, color: '#f4efe2', accent: '#8a7f6a' },
  { value: 5, color: '#e98aa8', accent: '#9c2f57' },
  { value: 10, color: '#7fb8dc', accent: '#2a5f8a' },
  { value: 20, color: '#62b07e', accent: '#1f6b42' },
  { value: 50, color: '#9b72c2', accent: '#5a2a82' },
  { value: 100, color: '#d9a05b', accent: '#8a5420' },
  { value: 500, color: '#e8c95a', accent: '#8a6a12' },
];

/* -------------------------------------------------------------------------- */
/*                                   Tema                                     */
/* -------------------------------------------------------------------------- */

export const ccTheme: Theme = {
  id: 'cc',
  name: 'CC Edition',
  subtitle: 'Community board',
  spaces,
  cards: {
    chance: chanceCards,
    community: communityCards,
  },
  groups,
  tokens,
  banknotes,
  labels: {
    currency: '€',
    go: 'VIA!',
    jail: 'Multis',
    justVisiting: 'In visita',
    freeParking: 'Freemium Parking',
    goToJail: 'Vai nei Multis!',
    chance: 'Probabilità',
    communityChest: 'Imprevisti',
    incomeTax: 'Deadbeat Tax',
    luxuryTax: 'Shop Purchase',
    station: 'Battle Ship',
    utility: 'Servizio',
    salary: 'Stipendio',
  },
  art: {
    palette: {
      board: '#e8e3ee',
      tile: '#f5f1f7',
      ink: '#20162b',
      accent: '#7b2d8e',
      ribbon: '#5a2a82',
    },
    centerTitle: 'CC EDITION',
    centerSubtitle: 'Community Board',
    cardBackMark: 'CC',
    disclaimer:
      'Progetto fan privato non commerciale, non affiliato né sponsorizzato da Hasbro. MONOPOLY è un marchio registrato di Hasbro. CC Edition: tributo al torneo fan di Conquer Club.',
    credit: 'Omaggio al torneo fan «Monopoly: CC Edition» di Conquer Club.',
  },
};
