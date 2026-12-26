import type { Theme } from '@monopoly/protocol';

/**
 * Tema "Classico" italiano — Monopoly Classico (Hasbro, codice C1009).
 *
 * Fonti:
 * - Regolamento ufficiale Hasbro C1009 (edizione italiana, 2022),
 *   https://instructions.hasbro.com/api/download/C1009_it-it_monopoly-classico.pdf
 * - Valori e nomi delle 28 proprietà: contratti classici C1009 (i contratti di
 *   Bastioni Gran Sasso, Viale Monterosa, Viale Vesuvio, Stazione Sud, Largo
 *   Colombo € 240 e delle due Società compaiono nel PDF; gli altri valori sono
 *   quelli standard dell'edizione classica italiana, verificati con fonti
 *   italiane indipendenti).
 * - Testi delle carte: il PDF C1009 non riporta i testi delle 32 carte; i testi
 *   qui sotto sono la localizzazione italiana del mazzo classico C1009
 *   (16 Probabilità + 16 Imprevisti). Dettagli e punti dubbi sono documentati
 *   in docs/rules/c1009.md.
 *
 * Valuta: "€" (euro). Tutti gli importi sono interi in €; nei testi delle carte
 * il formato è `€ 200`, `€ 1.500`.
 */
export const classicTheme: Theme = {
  id: 'classic',
  name: 'Monopoly Classico',
  subtitle: 'Edizione italiana',

  /* ---------------------------------------------------------------------- */
  /* 40 caselle, in ordine 0..39 (senso orario, 0 = VIA!)                    */
  /* ---------------------------------------------------------------------- */
  spaces: [
    {
      index: 0,
      type: 'go',
      name: 'VIA!',
      shortName: 'VIA!',
    },
    {
      index: 1,
      type: 'street',
      name: 'Vicolo Corto',
      shortName: 'Vicolo Corto',
      group: 'brown',
      deed: {
        kind: 'street',
        price: 60,
        rent: [2, 10, 30, 90, 160, 250],
        houseCost: 50,
        mortgage: 30,
      },
    },
    {
      index: 2,
      type: 'community',
      name: 'Imprevisti',
      shortName: 'Imprevisti',
      deck: 'community',
    },
    {
      index: 3,
      type: 'street',
      name: 'Vicolo Stretto',
      shortName: 'Vicolo Stretto',
      group: 'brown',
      deed: {
        kind: 'street',
        price: 60,
        rent: [4, 20, 60, 180, 320, 450],
        houseCost: 50,
        mortgage: 30,
      },
    },
    {
      index: 4,
      type: 'tax',
      name: 'Tassa patrimoniale',
      shortName: 'Tassa patrimoniale',
      taxAmount: 200,
    },
    {
      index: 5,
      type: 'station',
      name: 'Stazione Sud',
      shortName: 'Stazione Sud',
      deed: {
        kind: 'station',
        price: 200,
        rent: [25, 50, 100, 200],
        mortgage: 100,
      },
    },
    {
      index: 6,
      type: 'street',
      name: 'Bastioni Gran Sasso',
      shortName: 'Bastioni Gran Sasso',
      group: 'lightblue',
      deed: {
        kind: 'street',
        price: 100,
        rent: [6, 30, 90, 270, 400, 550],
        houseCost: 50,
        mortgage: 50,
      },
    },
    {
      index: 7,
      type: 'chance',
      name: 'Probabilità',
      shortName: 'Probabilità',
      deck: 'chance',
    },
    {
      index: 8,
      type: 'street',
      name: 'Viale Monterosa',
      shortName: 'Viale Monterosa',
      group: 'lightblue',
      deed: {
        kind: 'street',
        price: 100,
        rent: [6, 30, 90, 270, 400, 550],
        houseCost: 50,
        mortgage: 50,
      },
    },
    {
      index: 9,
      type: 'street',
      name: 'Viale Vesuvio',
      shortName: 'Viale Vesuvio',
      group: 'lightblue',
      deed: {
        kind: 'street',
        price: 120,
        rent: [8, 40, 100, 300, 450, 600],
        houseCost: 50,
        mortgage: 60,
      },
    },
    {
      index: 10,
      type: 'jail',
      name: 'Prigione / Transito',
      shortName: 'Prigione',
    },
    {
      index: 11,
      type: 'street',
      name: 'Via Accademia',
      shortName: 'Via Accademia',
      group: 'pink',
      deed: {
        kind: 'street',
        price: 140,
        rent: [10, 50, 150, 450, 625, 750],
        houseCost: 100,
        mortgage: 70,
      },
    },
    {
      index: 12,
      type: 'utility',
      name: 'Società Elettrica',
      shortName: 'Società Elettrica',
      deed: {
        kind: 'utility',
        price: 150,
        multipliers: [4, 10],
        mortgage: 75,
      },
    },
    {
      index: 13,
      type: 'street',
      name: 'Corso Ateneo',
      shortName: 'Corso Ateneo',
      group: 'pink',
      deed: {
        kind: 'street',
        price: 140,
        rent: [10, 50, 150, 450, 625, 750],
        houseCost: 100,
        mortgage: 70,
      },
    },
    {
      index: 14,
      type: 'street',
      name: 'Piazza Università',
      shortName: 'Piazza Università',
      group: 'pink',
      deed: {
        kind: 'street',
        price: 160,
        rent: [12, 60, 180, 500, 700, 900],
        houseCost: 100,
        mortgage: 80,
      },
    },
    {
      index: 15,
      type: 'station',
      name: 'Stazione Ovest',
      shortName: 'Stazione Ovest',
      deed: {
        kind: 'station',
        price: 200,
        rent: [25, 50, 100, 200],
        mortgage: 100,
      },
    },
    {
      index: 16,
      type: 'street',
      name: 'Via Verdi',
      shortName: 'Via Verdi',
      group: 'orange',
      deed: {
        kind: 'street',
        price: 180,
        rent: [14, 70, 200, 550, 750, 950],
        houseCost: 100,
        mortgage: 90,
      },
    },
    {
      index: 17,
      type: 'community',
      name: 'Imprevisti',
      shortName: 'Imprevisti',
      deck: 'community',
    },
    {
      index: 18,
      type: 'street',
      name: 'Corso Raffaello',
      shortName: 'Corso Raffaello',
      group: 'orange',
      deed: {
        kind: 'street',
        price: 180,
        rent: [14, 70, 200, 550, 750, 950],
        houseCost: 100,
        mortgage: 90,
      },
    },
    {
      index: 19,
      type: 'street',
      name: 'Piazza Dante',
      shortName: 'Piazza Dante',
      group: 'orange',
      deed: {
        kind: 'street',
        price: 200,
        rent: [16, 80, 220, 600, 800, 1000],
        houseCost: 100,
        mortgage: 100,
      },
    },
    {
      index: 20,
      type: 'free',
      name: 'Parcheggio gratuito',
      shortName: 'Parcheggio gratuito',
    },
    {
      index: 21,
      type: 'street',
      name: 'Via Marco Polo',
      shortName: 'Via Marco Polo',
      group: 'red',
      deed: {
        kind: 'street',
        price: 220,
        rent: [18, 90, 250, 700, 875, 1050],
        houseCost: 150,
        mortgage: 110,
      },
    },
    {
      index: 22,
      type: 'chance',
      name: 'Probabilità',
      shortName: 'Probabilità',
      deck: 'chance',
    },
    {
      index: 23,
      type: 'street',
      name: 'Corso Magellano',
      shortName: 'Corso Magellano',
      group: 'red',
      deed: {
        kind: 'street',
        price: 220,
        rent: [18, 90, 250, 700, 875, 1050],
        houseCost: 150,
        mortgage: 110,
      },
    },
    {
      index: 24,
      type: 'street',
      name: 'Largo Colombo',
      shortName: 'Largo Colombo',
      group: 'red',
      deed: {
        kind: 'street',
        price: 240,
        rent: [20, 100, 300, 750, 925, 1100],
        houseCost: 150,
        mortgage: 120,
      },
    },
    {
      index: 25,
      type: 'station',
      name: 'Stazione Nord',
      shortName: 'Stazione Nord',
      deed: {
        kind: 'station',
        price: 200,
        rent: [25, 50, 100, 200],
        mortgage: 100,
      },
    },
    {
      index: 26,
      type: 'street',
      name: 'Viale Costantino',
      shortName: 'Viale Costantino',
      group: 'yellow',
      deed: {
        kind: 'street',
        price: 260,
        rent: [22, 110, 330, 800, 975, 1150],
        houseCost: 150,
        mortgage: 130,
      },
    },
    {
      index: 27,
      type: 'street',
      name: 'Viale Traiano',
      shortName: 'Viale Traiano',
      group: 'yellow',
      deed: {
        kind: 'street',
        price: 260,
        rent: [22, 110, 330, 800, 975, 1150],
        houseCost: 150,
        mortgage: 130,
      },
    },
    {
      index: 28,
      type: 'utility',
      name: 'Società Acqua Potabile',
      shortName: 'Società Acqua Potabile',
      deed: {
        kind: 'utility',
        price: 150,
        multipliers: [4, 10],
        mortgage: 75,
      },
    },
    {
      index: 29,
      type: 'street',
      name: 'Piazza Giulio Cesare',
      shortName: 'Piazza Giulio Cesare',
      group: 'yellow',
      deed: {
        kind: 'street',
        price: 280,
        rent: [24, 120, 360, 850, 1025, 1200],
        houseCost: 150,
        mortgage: 140,
      },
    },
    {
      index: 30,
      type: 'gotojail',
      name: 'Vai in prigione!',
      shortName: 'Vai in prigione!',
    },
    {
      index: 31,
      type: 'street',
      name: 'Via Roma',
      shortName: 'Via Roma',
      group: 'green',
      deed: {
        kind: 'street',
        price: 300,
        rent: [26, 130, 390, 900, 1100, 1275],
        houseCost: 200,
        mortgage: 150,
      },
    },
    {
      index: 32,
      type: 'street',
      name: 'Corso Impero',
      shortName: 'Corso Impero',
      group: 'green',
      deed: {
        kind: 'street',
        price: 300,
        rent: [26, 130, 390, 900, 1100, 1275],
        houseCost: 200,
        mortgage: 150,
      },
    },
    {
      index: 33,
      type: 'community',
      name: 'Imprevisti',
      shortName: 'Imprevisti',
      deck: 'community',
    },
    {
      index: 34,
      type: 'street',
      name: 'Largo Augusto',
      shortName: 'Largo Augusto',
      group: 'green',
      deed: {
        kind: 'street',
        price: 320,
        rent: [28, 150, 450, 1000, 1200, 1400],
        houseCost: 200,
        mortgage: 160,
      },
    },
    {
      index: 35,
      type: 'station',
      name: 'Stazione Est',
      shortName: 'Stazione Est',
      deed: {
        kind: 'station',
        price: 200,
        rent: [25, 50, 100, 200],
        mortgage: 100,
      },
    },
    {
      index: 36,
      type: 'chance',
      name: 'Probabilità',
      shortName: 'Probabilità',
      deck: 'chance',
    },
    {
      index: 37,
      type: 'street',
      name: 'Viale dei Giardini',
      shortName: 'Viale dei Giardini',
      group: 'darkblue',
      deed: {
        kind: 'street',
        price: 350,
        rent: [35, 175, 500, 1100, 1300, 1500],
        houseCost: 200,
        mortgage: 175,
      },
    },
    {
      index: 38,
      type: 'tax',
      name: 'Tassa di lusso',
      shortName: 'Tassa di lusso',
      taxAmount: 100,
    },
    {
      index: 39,
      type: 'street',
      name: 'Parco della Vittoria',
      shortName: 'Parco della Vittoria',
      group: 'darkblue',
      deed: {
        kind: 'street',
        price: 400,
        rent: [50, 200, 600, 1400, 1700, 2000],
        houseCost: 200,
        mortgage: 200,
      },
    },
  ],

  /* ---------------------------------------------------------------------- */
  /* 32 carte: 16 Probabilità (chance) + 16 Imprevisti (community)           */
  /* ---------------------------------------------------------------------- */
  cards: {
    // ------------------------------------------------------------------ //
    // PROBABILITÀ — mazzo "chance" (id ch-01..ch-16)                      //
    // ------------------------------------------------------------------ //
    chance: [
      {
        id: 'ch-01',
        deck: 'chance',
        text: 'Andate fino al Parco della Vittoria.',
        effect: { type: 'advance', to: 39 },
      },
      {
        id: 'ch-02',
        deck: 'chance',
        text: 'Andate fino al Via! e ritirate € 200.',
        effect: { type: 'advance', to: 0 },
      },
      {
        id: 'ch-03',
        deck: 'chance',
        text: 'Andate fino a Largo Colombo. Se passate dal Via!, ritirate € 200.',
        effect: { type: 'advance', to: 24 },
      },
      {
        id: 'ch-04',
        deck: 'chance',
        text: 'Andate fino a Via Accademia. Se passate dal Via!, ritirate € 200.',
        effect: { type: 'advance', to: 11 },
      },
      {
        id: 'ch-05',
        deck: 'chance',
        text: 'Andate fino alla società più vicina. Se è libera, compratela; se appartiene a un altro giocatore, lanciate i dadi e pagategli 10 volte il totale ottenuto.',
        effect: { type: 'advanceNearest', kind: 'utility', rentMultiplier: 10 },
      },
      {
        id: 'ch-06',
        deck: 'chance',
        text: "Andate fino alla stazione più vicina. Se è libera, compratela; se appartiene a un altro giocatore, pagategli il doppio dell'affitto che gli spetterebbe.",
        effect: { type: 'advanceNearest', kind: 'station', rentMultiplier: 2 },
      },
      {
        id: 'ch-07',
        deck: 'chance',
        text: "Andate fino alla stazione più vicina. Se è libera, compratela; se appartiene a un altro giocatore, pagategli il doppio dell'affitto che gli spetterebbe.",
        effect: { type: 'advanceNearest', kind: 'station', rentMultiplier: 2 },
      },
      {
        id: 'ch-08',
        deck: 'chance',
        text: 'La Banca vi paga un dividendo di € 50.',
        effect: { type: 'collect', amount: 50 },
      },
      {
        id: 'ch-09',
        deck: 'chance',
        text: 'Potete uscire gratis di prigione con questo cartoncino. Potete conservarlo o venderlo.',
        effect: { type: 'jailFree' },
      },
      {
        id: 'ch-10',
        deck: 'chance',
        text: 'Fate 3 passi indietro (con tanti auguri).',
        effect: { type: 'goBack', steps: 3 },
      },
      {
        id: 'ch-11',
        deck: 'chance',
        text: 'Andate in prigione direttamente. Non passate dal Via! e non ritirate € 200.',
        effect: { type: 'goToJail' },
      },
      {
        id: 'ch-12',
        deck: 'chance',
        text: 'Riparate tutti i vostri fabbricati: versate € 25 per ogni casa e € 100 per ogni albergo.',
        effect: { type: 'repairs', perHouse: 25, perHotel: 100 },
      },
      {
        id: 'ch-13',
        deck: 'chance',
        text: 'Multa per eccesso di velocità: € 15.',
        effect: { type: 'pay', amount: 15 },
      },
      {
        id: 'ch-14',
        deck: 'chance',
        text: 'Andate fino alla Stazione Sud. Se passate dal Via!, ritirate € 200.',
        effect: { type: 'advance', to: 5 },
      },
      {
        id: 'ch-15',
        deck: 'chance',
        text: 'Siete stati eletti presidente del consiglio di amministrazione: pagate € 50 a ogni giocatore.',
        effect: { type: 'payEach', amount: 50 },
      },
      {
        id: 'ch-16',
        deck: 'chance',
        text: 'I vostri immobili e il vostro prestito fruttano: ritirate € 150.',
        effect: { type: 'collect', amount: 150 },
      },
    ],

    // ------------------------------------------------------------------ //
    // IMPREVISTI — mazzo "community" (id cc-01..cc-16)                    //
    // ------------------------------------------------------------------ //
    community: [
      {
        id: 'cc-01',
        deck: 'community',
        text: 'Andate fino al Via! e ritirate € 200.',
        effect: { type: 'advance', to: 0 },
      },
      {
        id: 'cc-02',
        deck: 'community',
        text: 'La Banca commette un errore a vostro favore: ritirate € 200.',
        effect: { type: 'collect', amount: 200 },
      },
      {
        id: 'cc-03',
        deck: 'community',
        text: 'Pagate la parcella del dottore: € 50.',
        effect: { type: 'pay', amount: 50 },
      },
      {
        id: 'cc-04',
        deck: 'community',
        text: 'La vendita delle vostre azioni vi frutta € 50.',
        effect: { type: 'collect', amount: 50 },
      },
      {
        id: 'cc-05',
        deck: 'community',
        text: 'Potete uscire gratis di prigione con questo cartoncino. Potete conservarlo o venderlo.',
        effect: { type: 'jailFree' },
      },
      {
        id: 'cc-06',
        deck: 'community',
        text: 'Andate in prigione direttamente. Non passate dal Via! e non ritirate € 200.',
        effect: { type: 'goToJail' },
      },
      {
        id: 'cc-07',
        deck: 'community',
        text: 'Il vostro fondo vacanze matura: ritirate € 100.',
        effect: { type: 'collect', amount: 100 },
      },
      {
        id: 'cc-08',
        deck: 'community',
        text: "Rimborso dell'imposta sul reddito: ritirate € 20.",
        effect: { type: 'collect', amount: 20 },
      },
      {
        id: 'cc-09',
        deck: 'community',
        text: 'È il vostro compleanno: ogni giocatore vi regala € 10.',
        effect: { type: 'collectEach', amount: 10 },
      },
      {
        id: 'cc-10',
        deck: 'community',
        text: 'La vostra assicurazione sulla vita matura: ritirate € 100.',
        effect: { type: 'collect', amount: 100 },
      },
      {
        id: 'cc-11',
        deck: 'community',
        text: 'Pagate le spese ospedaliere: € 100.',
        effect: { type: 'pay', amount: 100 },
      },
      {
        id: 'cc-12',
        deck: 'community',
        text: 'Pagate la tassa scolastica: € 150.',
        effect: { type: 'pay', amount: 150 },
      },
      {
        id: 'cc-13',
        deck: 'community',
        text: 'Ricevete € 25 per una consulenza.',
        effect: { type: 'collect', amount: 25 },
      },
      {
        id: 'cc-14',
        deck: 'community',
        text: 'Dovete pagare le riparazioni stradali: € 40 per ogni casa e € 115 per ogni albergo.',
        effect: { type: 'repairs', perHouse: 40, perHotel: 115 },
      },
      {
        id: 'cc-15',
        deck: 'community',
        text: 'Avete vinto il secondo premio in un concorso di bellezza: ritirate € 10.',
        effect: { type: 'collect', amount: 10 },
      },
      {
        id: 'cc-16',
        deck: 'community',
        text: "Entrate in possesso di un'eredità di € 100.",
        effect: { type: 'collect', amount: 100 },
      },
    ],
  },

  /* ---------------------------------------------------------------------- */
  /* 8 gruppi colore (colori classici; textColor ad alto contrasto)          */
  /* ---------------------------------------------------------------------- */
  groups: {
    brown: { id: 'brown', name: 'Marrone', color: '#955436', textColor: '#ffffff' },
    lightblue: { id: 'lightblue', name: 'Azzurro', color: '#aae0fa', textColor: '#16231c' },
    pink: { id: 'pink', name: 'Rosa', color: '#c92a86', textColor: '#ffffff' },
    orange: { id: 'orange', name: 'Arancione', color: '#f7941d', textColor: '#16231c' },
    red: { id: 'red', name: 'Rosso', color: '#dd1720', textColor: '#ffffff' },
    yellow: { id: 'yellow', name: 'Giallo', color: '#fef200', textColor: '#16231c' },
    green: { id: 'green', name: 'Verde', color: '#1fb25a', textColor: '#0b2a17' },
    darkblue: { id: 'darkblue', name: 'Blu scuro', color: '#0072bb', textColor: '#ffffff' },
  },

  /* ---------------------------------------------------------------------- */
  /* 8 pedine classiche                                                      */
  /* ---------------------------------------------------------------------- */
  tokens: [
    { id: 'tophat', name: 'Cappello a cilindro' },
    { id: 'car', name: 'Automobile' },
    { id: 'dog', name: 'Cane' },
    { id: 'ship', name: 'Nave da guerra' },
    { id: 'boot', name: 'Stivale' },
    { id: 'thimble', name: 'Ditale' },
    { id: 'iron', name: 'Ferro da stiro' },
    { id: 'wheelbarrow', name: 'Carriola' },
  ],

  /* ---------------------------------------------------------------------- */
  /* Banconote €: tagli 1, 5, 10, 20, 50, 100, 500 (colori classici)          */
  /* ---------------------------------------------------------------------- */
  banknotes: [
    { value: 1, color: '#f5f0e6', accent: '#b8a98a' },
    { value: 5, color: '#f4b6c8', accent: '#c94f7c' },
    { value: 10, color: '#a9d6ee', accent: '#3f7fa6' },
    { value: 20, color: '#a8d5a2', accent: '#3f8a4a' },
    { value: 50, color: '#cdb0e6', accent: '#7e4fa8' },
    { value: 100, color: '#e8d3a0', accent: '#a37d2f' },
    { value: 500, color: '#f3bf73', accent: '#b06a1a' },
  ],

  /* ---------------------------------------------------------------------- */
  /* Etichette italiane                                                      */
  /* ---------------------------------------------------------------------- */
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

  /* ---------------------------------------------------------------------- */
  /* Arte / palette / disclaimer                                             */
  /* ---------------------------------------------------------------------- */
  art: {
    palette: {
      board: '#cfe3cc',
      tile: '#f4f0e2',
      ink: '#16231c',
      accent: '#c62828',
      ribbon: '#c62828',
    },
    centerTitle: 'MONOPOLY',
    centerSubtitle: 'Classico',
    cardBackMark: 'MONOPOLY',
    disclaimer:
      'Progetto fan privato non commerciale, non affiliato né sponsorizzato da Hasbro. MONOPOLY è un marchio registrato di Hasbro.',
    credit:
      'Dati e regole basati sul regolamento ufficiale Hasbro C1009 (Monopoly Classico, edizione italiana).',
  },
};
