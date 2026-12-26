import { describe, expect, it } from 'vitest';
import type {
  BanknoteDef,
  GameCard,
  StreetDeed,
  Theme,
  ThemeSpace,
} from '@monopoly/protocol';
import {
  BANKNOTE_DISCLAIMER,
  BOARD_CENTER_SPAN,
  BOARD_GRID,
  BOARD_SPACES,
  CARD_H,
  CARD_W,
  EVENT_CARD_H,
  EVENT_CARD_SCALE,
  EVENT_CARD_W,
  banknoteSerial,
  boardMetrics,
  buildBanknoteModel,
  buildContractModel,
  buildEventCardModel,
  createThemeArt,
  effectGlyph,
  ensureReadable,
  eventCardBodyLayout,
  fitSingleLine,
  fitWrappedText,
  formatAmount,
  formatMoney,
  getCachedThemeArt,
  getDeckStyle,
  getGroupStyle,
  getSpaceMap,
  getThemeStyle,
  isGameCardLike,
  isSpaceLike,
  mixColor,
  mulberry32,
  normalizeArtSize,
  parseColor,
  relativeLuminance,
  spaceCenter,
  spaceLayout,
  spaceRect,
  spaceRotation,
  spaceSide,
  spaceToCell,
  truncateWithEllipsis,
  wrapText,
} from './index';
import type { Measure } from './text';

/* -------------------------------------------------------------------------- */
/*                                   Fixture                                  */
/* -------------------------------------------------------------------------- */

const STREET_DEED: StreetDeed = {
  kind: 'street',
  price: 60,
  rent: [2, 10, 30, 90, 160, 250],
  houseCost: 50,
  mortgage: 30,
};

function streetDeed(price: number): StreetDeed {
  return { ...STREET_DEED, price };
}

const STREET: ThemeSpace = {
  index: 1,
  type: 'street',
  name: 'Viale dei Giardini',
  group: 'brown',
  deed: STREET_DEED,
};

const STATION: ThemeSpace = {
  index: 5,
  type: 'station',
  name: 'Stazione Nord',
  deed: { kind: 'station', price: 200, rent: [25, 50, 100, 200], mortgage: 100 },
};

const UTILITY: ThemeSpace = {
  index: 12,
  type: 'utility',
  name: 'Società Elettrica',
  deed: { kind: 'utility', price: 150, multipliers: [4, 10], mortgage: 75 },
};

const TAX: ThemeSpace = { index: 4, type: 'tax', name: 'Tassa patrimoniale', taxAmount: 200 };
const CHANCE_SPACE: ThemeSpace = { index: 7, type: 'chance', name: 'Probabilità', deck: 'chance' };
const COMMUNITY_SPACE: ThemeSpace = { index: 2, type: 'community', name: 'Imprevisti', deck: 'community' };
const GO: ThemeSpace = { index: 0, type: 'go', name: 'VIA!' };

function makeTheme(id: 'classic' | 'cc'): Theme {
  const isCc = id === 'cc';
  const spaces: ThemeSpace[] = [
    GO,
    STREET,
    COMMUNITY_SPACE,
    { ...STREET, index: 3, name: 'Vicolo Corto' },
    TAX,
    STATION,
    CHANCE_SPACE,
    { ...STREET, index: 8, name: 'Corso Vittorio Emanuele' },
    { ...STREET, index: 9, name: 'Piazza San Marco' },
    { ...STREET, index: 10, name: 'Prigione' },
    { ...STREET, index: 11, name: 'Via Roma', group: 'lightblue', deed: streetDeed(100) },
    UTILITY,
    { ...STREET, index: 17, name: 'Viale Lungomare', group: 'pink', deed: streetDeed(140) },
    { ...STREET, index: 21, name: 'Corso Nazionale', group: 'red', deed: streetDeed(220) },
    { ...STREET, index: 31, name: 'Parco della Vittoria', group: 'darkblue', deed: streetDeed(400) },
  ];
  return {
    id,
    name: isCc ? 'CC Edition' : 'Monopoly Classico',
    subtitle: isCc ? 'Community Board' : 'Edizione italiana',
    spaces,
    cards: { chance: [], community: [] },
    groups: isCc
      ? ({
          brown: { id: 'brown', name: 'Brown', color: '#6b4a3a', textColor: '#ffffff' },
          lightblue: { id: 'lightblue', name: 'Cyan', color: '#39c0d6', textColor: '#082026' },
          pink: { id: 'pink', name: 'Magenta', color: '#c026a0', textColor: '#ffffff' },
          orange: { id: 'orange', name: 'Orange', color: '#ef7d22', textColor: '#ffffff' },
          red: { id: 'red', name: 'Red', color: '#d21f3c', textColor: '#ffffff' },
          yellow: { id: 'yellow', name: 'Yellow', color: '#f3d02f', textColor: '#2a2308' },
          green: { id: 'green', name: 'Green', color: '#1aa260', textColor: '#ffffff' },
          darkblue: { id: 'darkblue', name: 'Navy', color: '#27408b', textColor: '#ffffff' },
        } as Theme['groups'])
      : ({} as Theme['groups']),
    tokens: [],
    banknotes: [],
    labels: {
      currency: '€',
      go: 'VIA!',
      jail: isCc ? 'Multis' : 'In prigione!',
      justVisiting: 'In visita',
      freeParking: isCc ? 'Freemium Parking' : 'Parcheggio gratuito',
      goToJail: isCc ? 'Vai nei Multis!' : 'Vai in prigione!',
      chance: 'Probabilità',
      communityChest: 'Imprevisti',
      incomeTax: isCc ? 'Deadbeat Tax' : 'Tassa patrimoniale',
      luxuryTax: isCc ? 'Shop Purchase' : 'Tassa di lusso',
      station: isCc ? 'Battle Ship' : 'Stazione',
      utility: 'Società',
      salary: 'Stipendio',
    },
    art: {
      palette: isCc
        ? { board: '#e8e3ee', tile: '#f5f1f7', ink: '#20162b', accent: '#7b2d8e', ribbon: '#5a2a82' }
        : { board: '#d9e5d6', tile: '#eef3eb', ink: '#16231c', accent: '#c62828', ribbon: '#c62828' },
      centerTitle: isCc ? 'CC EDITION' : 'MONOPOLY',
      centerSubtitle: isCc ? 'Community Board' : 'Classico',
      cardBackMark: isCc ? 'CC' : 'MONOPOLY',
      disclaimer: 'Disclaimer di prova.',
    },
  };
}

const CHANCE_CARD: GameCard = {
  id: 'ch-01',
  deck: 'chance',
  text: 'Avanzate fino al VIA e ritirate € 200.',
  effect: { type: 'advance', to: 0 },
};

const COMMUNITY_CARD: GameCard = {
  id: 'cc-01',
  deck: 'community',
  text: 'Errore della banca in vostro favore: ricevete € 50.',
  effect: { type: 'collect', amount: 50 },
};

/** Testo più lungo dei mazzi reali (~154 caratteri): serve a verificare l'area utile. */
const LONGEST_CARD_TEXT =
  'Andate fino alla società più vicina. Se è libera, compratela; se appartiene a un altro giocatore, lanciate i dadi e pagategli 10 volte il totale ottenuto.';

/* -------------------------------------------------------------------------- */
/*                            Geometria del tabellone                         */
/* -------------------------------------------------------------------------- */

describe('layout tabellone 11×11', () => {
  it('mappa gli angoli e i lati secondo il contratto', () => {
    expect(spaceToCell(0)).toEqual({ col: 10, row: 10 }); // VIA in basso a destra
    expect(spaceToCell(5)).toEqual({ col: 5, row: 10 });
    expect(spaceToCell(10)).toEqual({ col: 0, row: 10 }); // prigione in basso a sinistra
    expect(spaceToCell(15)).toEqual({ col: 0, row: 5 });
    expect(spaceToCell(20)).toEqual({ col: 0, row: 0 }); // parcheggio in alto a sinistra
    expect(spaceToCell(25)).toEqual({ col: 5, row: 0 });
    expect(spaceToCell(30)).toEqual({ col: 10, row: 0 }); // vai in prigione in alto a destra
    expect(spaceToCell(39)).toEqual({ col: 10, row: 9 });
  });

  it('copre esattamente il perimetro con 40 caselle uniche', () => {
    const seen = new Set<string>();
    for (let i = 0; i < BOARD_SPACES; i++) {
      const { col, row } = spaceToCell(i);
      expect(col).toBeGreaterThanOrEqual(0);
      expect(col).toBeLessThan(BOARD_GRID);
      expect(row).toBeGreaterThanOrEqual(0);
      expect(row).toBeLessThan(BOARD_GRID);
      const onPerimeter = col === 0 || col === 10 || row === 0 || row === 10;
      expect(onPerimeter).toBe(true);
      seen.add(`${col},${row}`);
    }
    expect(seen.size).toBe(40);
  });

  it('respinge indici fuori range', () => {
    expect(() => spaceToCell(-1)).toThrow(RangeError);
    expect(() => spaceToCell(40)).toThrow(RangeError);
    expect(() => spaceToCell(1.5)).toThrow(RangeError);
  });

  it('assegna lati e rotazioni coerenti (testo leggibile dai rispettivi lati)', () => {
    expect(spaceSide(0)).toBe('corner');
    expect(spaceSide(1)).toBe('bottom');
    expect(spaceSide(5)).toBe('bottom');
    expect(spaceSide(11)).toBe('left');
    expect(spaceSide(21)).toBe('top');
    expect(spaceSide(35)).toBe('right');

    expect(spaceRotation(5)).toBe(0);
    expect(spaceRotation(15)).toBeCloseTo(Math.PI / 2);
    expect(spaceRotation(25)).toBeCloseTo(Math.PI);
    expect(spaceRotation(35)).toBeCloseTo(-Math.PI / 2);
    // angoli in basso dritti, angoli in alto a 180°
    expect(spaceRotation(0)).toBe(0);
    expect(spaceRotation(10)).toBe(0);
    expect(spaceRotation(20)).toBeCloseTo(Math.PI);
    expect(spaceRotation(30)).toBeCloseTo(Math.PI);
  });

  it('descrive correttamente il layout delle caselle', () => {
    expect(spaceLayout(0)).toMatchObject({ side: 'corner', corner: 'br', isCorner: true, col: 10, row: 10 });
    expect(spaceLayout(10)).toMatchObject({ corner: 'bl', rotation: 0 });
    expect(spaceLayout(20)).toMatchObject({ corner: 'tl', rotation: Math.PI });
    expect(spaceLayout(30)).toMatchObject({ corner: 'tr' });
    expect(spaceLayout(12)).toMatchObject({ side: 'left', isCorner: false });
  });

  it('calcola metriche, rettangoli e centro 9×9', () => {
    const m = boardMetrics(4096);
    expect(m.cell).toBeCloseTo(4096 / 11);
    expect(m.center).toEqual({ x: m.cell, y: m.cell, w: m.cell * BOARD_CENTER_SPAN, h: m.cell * BOARD_CENTER_SPAN });
    const r0 = spaceRect(0, 4096);
    expect(r0.x).toBeCloseTo(10 * m.cell);
    expect(r0.y).toBeCloseTo(10 * m.cell);
    expect(r0.w).toBeCloseTo(m.cell);
    const c15 = spaceCenter(15, 4096);
    expect(c15.x).toBeCloseTo(0.5 * m.cell);
    expect(c15.y).toBeCloseTo(5.5 * m.cell);
  });

  it('normalizza la dimensione richiesta', () => {
    expect(normalizeArtSize(undefined)).toBe(4096);
    expect(normalizeArtSize(2048)).toBe(2048);
    expect(normalizeArtSize(4096)).toBe(4096);
    expect(normalizeArtSize({ size: 2048 })).toBe(2048);
    expect(normalizeArtSize({ size: 4096 })).toBe(4096);
    expect(normalizeArtSize(1234 as unknown as number)).toBe(4096);
  });
});

/* -------------------------------------------------------------------------- */
/*                               Formattazione                                */
/* -------------------------------------------------------------------------- */

describe('formattazione prezzi', () => {
  it('usa il punto italiano per le migliaia e la valuta del tema', () => {
    expect(formatAmount(60)).toBe('60');
    expect(formatAmount(400)).toBe('400');
    expect(formatAmount(1500)).toBe('1.500');
    expect(formatAmount(1234567)).toBe('1.234.567');
    expect(formatAmount(-2500)).toBe('-2.500');
    expect(formatMoney('€', 60)).toBe('€ 60');
    expect(formatMoney('€', 1500)).toBe('€ 1.500');
    // helper generico: usa il simbolo passato (valuta dal tema)
    expect(formatMoney('£', 60)).toBe('£ 60');
  });
});

/* -------------------------------------------------------------------------- */
/*                            Testo e impaginazione                           */
/* -------------------------------------------------------------------------- */

const syntheticMeasure = (size: number): Measure => {
  return (s: string) => Array.from(s).length * size * 0.55;
};

describe('testo: wrap, fit e troncamento', () => {
  it('manda a capo le parole e rispetta gli a capo espliciti', () => {
    const lines = wrapText('uno due tre quattro cinque', syntheticMeasure(10), 60);
    // ogni carattere ~5.5px → "uno due" = 38.5px, "uno due tre" = 60.5px > 60
    expect(lines).toEqual(['uno due', 'tre', 'quattro', 'cinque']);
    expect(wrapText('prima\nseconda', syntheticMeasure(10), 200)).toEqual(['prima', 'seconda']);
    expect(wrapText('', syntheticMeasure(10), 100)).toEqual(['']);
  });

  it('spezza le parole più lunghe della riga', () => {
    const lines = wrapText('AAAAAAAAAA', syntheticMeasure(10), 22);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(syntheticMeasure(10)(l)).toBeLessThanOrEqual(22);
    expect(lines.join('')).toBe('AAAAAAAAAA');
  });

  it('fitSingleLine sceglie la dimensione massima e tronca solo se necessario', () => {
    const fit = fitSingleLine('MONOPOLY', syntheticMeasure, { maxWidth: 200, maxSize: 40, minSize: 10 });
    expect(fit.size).toBe(40);
    expect(fit.width).toBeLessThanOrEqual(200);
    expect(fit.truncated).toBe(false);

    const small = fitSingleLine('MONOPOLY', syntheticMeasure, { maxWidth: 131, maxSize: 40, minSize: 10 });
    expect(small.size).toBeLessThan(40);
    expect(small.width).toBeLessThanOrEqual(131);

    const tiny = fitSingleLine('MONOPOLY', syntheticMeasure, { maxWidth: 20, maxSize: 40, minSize: 10 });
    expect(tiny.size).toBe(10);
    expect(tiny.truncated).toBe(true);
    expect(tiny.text.endsWith('…')).toBe(true);
  });

  it('fitWrappedText rispetta righe e altezza e tronca al minimo', () => {
    const text = 'Avanzate fino al VIA e ritirate € 200 passando dal via';
    const ok = fitWrappedText(text, syntheticMeasure, {
      maxWidth: 150,
      maxHeight: 120,
      maxLines: 4,
      maxSize: 20,
      minSize: 8,
    });
    expect(ok.fits).toBe(true);
    expect(ok.lines.length).toBeLessThanOrEqual(4);
    expect(ok.lines.length * ok.lineHeight).toBeLessThanOrEqual(120.0001);

    const tight = fitWrappedText(text, syntheticMeasure, {
      maxWidth: 60,
      maxHeight: 20,
      maxLines: 1,
      maxSize: 20,
      minSize: 12,
    });
    expect(tight.fits).toBe(false);
    expect(tight.lines.length).toBe(1);
    expect(tight.lines[0].endsWith('…')).toBe(true);
  });

  it('truncateWithEllipsis accorcia solo quando serve', () => {
    const m = syntheticMeasure(10);
    expect(truncateWithEllipsis('ciao', m, 100)).toBe('ciao');
    const t = truncateWithEllipsis('parola lunga', m, 40);
    expect(t.endsWith('…')).toBe(true);
    expect(m(t)).toBeLessThanOrEqual(40);
  });
});

/* -------------------------------------------------------------------------- */
/*                                  Colori                                    */
/* -------------------------------------------------------------------------- */

describe('utilità colore', () => {
  it('interpreta hex e rgb/rgba', () => {
    expect(parseColor('#c62828')).toEqual({ r: 198, g: 40, b: 40, a: 1 });
    expect(parseColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor('rgba(10, 20, 30, 0.5)')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(parseColor('non-un-colore')).toBeNull();
  });

  it('mescola colori e garantisce leggibilità', () => {
    expect(parseColor(mixColor('#000000', '#ffffff', 0.5))).toMatchObject({ r: 128, g: 128, b: 128 });
    // giallo chiaro su carta chiara: ensureReadable lo scurisce
    const readable = ensureReadable('#f2cf3a', '#f6f0dd', 3);
    expect(readable).not.toBe('#f2cf3a');
    expect(() => parseColor(readable)).not.toThrow();
  });
});

/* -------------------------------------------------------------------------- */
/*                           Stile, gruppi e temi                             */
/* -------------------------------------------------------------------------- */

describe('stile derivato dal tema', () => {
  it('usa i colori del tema quando i gruppi esistono', () => {
    const cc = makeTheme('cc');
    expect(getGroupStyle(cc, 'darkblue')).toMatchObject({ color: '#27408b', textColor: '#ffffff' });
    expect(getGroupStyle(cc, undefined)).toBeNull();
  });

  it('ha fallback per gruppi mancanti (temi ancora vuoti)', () => {
    const classic = makeTheme('classic'); // groups = {}
    const g = getGroupStyle(classic, 'brown');
    expect(g).not.toBeNull();
    expect(g!.color).toMatch(/^#/);
    expect(g!.name.length).toBeGreaterThan(0);
  });

  it('differenzia le palette dei mazzi tra Classico e CC', () => {
    const classic = getDeckStyle(makeTheme('classic'), 'chance');
    const ccChance = getDeckStyle(makeTheme('cc'), 'chance');
    const ccCommunity = getDeckStyle(makeTheme('cc'), 'community');
    expect(classic.color).toBe('#ef8a1f');
    expect(classic.icon).toBe('question');
    expect(ccChance.color).toBe('#d81b7a');
    expect(ccCommunity.color).toBe('#f08a24');
    expect(ccCommunity.icon).toBe('chest');
    expect(getDeckStyle(makeTheme('classic'), 'community').color).toBe('#59a7dc');
  });

  it('costruisce uno stile completo anche con tema placeholder (spaces/groups vuoti)', () => {
    const empty: Theme = {
      id: 'classic',
      name: 'Monopoly Classico',
      spaces: [],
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
        palette: { board: '#d9e5d6', tile: '#eef3eb', ink: '#16231c', accent: '#c62828', ribbon: '#c62828' },
        centerTitle: 'MONOPOLY',
        centerSubtitle: 'Classico',
        cardBackMark: 'MONOPOLY',
        disclaimer: 'x',
      },
    };
    const style = getThemeStyle(empty);
    expect(style.variant).toBe('classic');
    expect(style.board).toBe('#d9e5d6');
    expect(style.chance.label).toBe('Probabilità');
    expect(getSpaceMap(empty)).toHaveLength(40);
    expect(getSpaceMap(empty).every((s) => s === undefined)).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/*                          Contenuti carte e banconote                       */
/* -------------------------------------------------------------------------- */

describe('modelli di contenuto', () => {
  it('mappa gli spazi per indice, anche con array parziali o fuori ordine', () => {
    const theme = makeTheme('classic');
    const map = getSpaceMap(theme);
    expect(map).toHaveLength(40);
    expect(map[1]?.name).toBe('Viale dei Giardini');
    expect(map[5]?.type).toBe('station');
    expect(map[12]?.type).toBe('utility');
    expect(map[0]?.type).toBe('go');
    expect(map[39]).toBeUndefined();
    expect(theme.spaces).toHaveLength(15);
  });

  it('genera il contratto strada con tutte le righe italiane', () => {
    const model = buildContractModel(makeTheme('classic'), STREET);
    expect(model.kind).toBe('street');
    expect(model.kicker).toBe('TITOLO DI PROPRIETÀ');
    expect(model.title).toBe('VIALE DEI GIARDINI');
    expect(model.rows.map((r) => r.label)).toEqual([
      'Affitto',
      'Con 1 casa',
      'Con 2 case',
      'Con 3 case',
      'Con 4 case',
      'Con ALBERGO',
      "Prezzo d'acquisto",
      'Costo di ogni casa',
      'Valore ipoteca',
    ]);
    expect(model.rows[0].value).toBe('€ 2');
    expect(model.rows[5].value).toBe('€ 250');
    expect(model.rows[6].value).toBe('€ 60');
    expect(model.rows[7].value).toBe('€ 50');
    expect(model.rows[8].value).toBe('€ 30');
    expect(model.rows[5].accent).toBe(true);
    expect(model.rows[6].dividerBefore).toBe(true);
  });

  it('usa il colore del gruppo del tema per il contratto strada', () => {
    const cc = makeTheme('cc');
    const model = buildContractModel(cc, { ...STREET, group: 'pink', deed: streetDeed(1400) });
    expect(model.color).toBe('#c026a0');
    expect(model.textColor).toBe('#ffffff');
    expect(model.rows[6].value).toBe('€ 1.400');
  });

  it('genera il contratto stazione', () => {
    const model = buildContractModel(makeTheme('classic'), STATION);
    expect(model.kind).toBe('station');
    expect(model.icon).toBe('train');
    expect(model.rows.map((r) => r.label)).toEqual([
      'Affitto con 1 stazione',
      'Affitto con 2 stazioni',
      'Affitto con 3 stazioni',
      'Affitto con 4 stazioni',
      "Prezzo d'acquisto",
      'Valore ipoteca',
    ]);
    expect(model.rows[3].value).toBe('€ 200');
    expect(model.rows[4].dividerBefore).toBe(true);
  });

  it('genera il contratto società con i moltiplicatori del deed', () => {
    const model = buildContractModel(makeTheme('classic'), UTILITY);
    expect(model.kind).toBe('utility');
    expect(model.icon).toBe('bulb');
    expect(model.rows[0].label).toBe('Se possiedi 1 società: 4 volte il totale dei dadi');
    expect(model.rows[0].value).toBe('×4');
    expect(model.rows[1].label).toBe('Se possiedi 2 società: 10 volte il totale dei dadi');
    expect(model.rows[1].value).toBe('×10');
    expect(model.rows[2].value).toBe('€ 150');
    expect(model.rows[3].value).toBe('€ 75');
  });

  it('gestisce space undefined senza errori', () => {
    const model = buildContractModel(makeTheme('classic'), undefined);
    expect(model.kind).toBe('unknown');
    expect(model.rows.length).toBeGreaterThan(0);
    expect(model.color).toMatch(/^#|^rgb/);
  });

  it('genera il modello carta evento per entrambi i mazzi e temi', () => {
    const classic = buildEventCardModel(makeTheme('classic'), CHANCE_CARD);
    expect(classic.label).toBe('PROBABILITÀ');
    expect(classic.icon).toBe('question');
    expect(classic.color).toBe('#ef8a1f');
    expect(classic.text).toBe(CHANCE_CARD.text);
    expect(classic.footer).toContain('FAN EDITION');

    const cc = buildEventCardModel(makeTheme('cc'), COMMUNITY_CARD);
    expect(cc.label).toBe('IMPREVISTI');
    expect(cc.icon).toBe('chest');
    expect(cc.color).toBe('#f08a24');
    expect(cc.ink).toBeTruthy();

    const emptyText = buildEventCardModel(makeTheme('classic'), { ...CHANCE_CARD, text: '   ' });
    expect(emptyText.text.length).toBeGreaterThan(0);
  });

  it('mappa tutti gli effetti su un glifo', () => {
    expect(effectGlyph({ type: 'advance', to: 0 })).toBe('forward');
    expect(effectGlyph({ type: 'advanceNearest', kind: 'station', rentMultiplier: 2 })).toBe('nearest');
    expect(effectGlyph({ type: 'goBack', steps: 3 })).toBe('back');
    expect(effectGlyph({ type: 'goToJail' })).toBe('jail');
    expect(effectGlyph({ type: 'jailFree' })).toBe('key');
    expect(effectGlyph({ type: 'collect', amount: 100 })).toBe('collect');
    expect(effectGlyph({ type: 'pay', amount: 100 })).toBe('pay');
    expect(effectGlyph({ type: 'collectEach', amount: 50 })).toBe('people-in');
    expect(effectGlyph({ type: 'payEach', amount: 50 })).toBe('people-out');
    expect(effectGlyph({ type: 'repairs', perHouse: 25, perHotel: 100 })).toBe('repair');
    expect(effectGlyph(undefined)).toBe('forward');
  });

  it('genera il modello banconota con valore, seriale e disclaimer', () => {
    const denom: BanknoteDef = { value: 500, color: '#e8b23a', accent: '#7a5a12' };
    const model = buildBanknoteModel(makeTheme('classic'), denom);
    expect(model.valueText).toBe('€ 500');
    expect(model.disclaimer).toBe(BANKNOTE_DISCLAIMER);
    expect(model.serial).toBe(banknoteSerial(makeTheme('classic'), 500));
    expect(model.serial).toBe('FE-CL-500-A');
    expect(banknoteSerial(makeTheme('cc'), 20)).toBe('FE-CC-020-A');
    // colore chiaro su carta chiara: deve essere leggibile
    expect(model.ink).not.toBe(denom.color);
    expect(parseColor(model.ink)).not.toBeNull();
  });

  it('gestisce sia banconote pastello (color chiaro + accent scuro) sia colori invertiti', () => {
    const theme = makeTheme('classic');
    const pastel = buildBanknoteModel(theme, { value: 500, color: '#f3bf73', accent: '#b06a1a' });
    expect(relativeLuminance(pastel.tint)).toBeGreaterThan(0.5);
    expect(relativeLuminance(pastel.ink)).toBeLessThan(0.3);
    expect(pastel.wash).toBe('#f3bf73');

    // A7 può creare banconote al volo con color scuro e accent chiaro: ruoli invertiti
    const swapped = buildBanknoteModel(theme, { value: 250, color: '#3c7a52', accent: '#f2e6c8' });
    expect(relativeLuminance(swapped.ink)).toBeLessThan(0.35);
    expect(relativeLuminance(swapped.tint)).toBeGreaterThan(0.6);
    expect(swapped.wash).toBe('#f2e6c8');
  });

  it('usa la valuta da theme.labels.currency (€) e ripiega su € se assente', () => {
    const theme = makeTheme('cc');
    expect(theme.labels.currency).toBe('€');
    expect(buildContractModel(theme, { ...STREET, group: 'pink', deed: streetDeed(1500) }).rows[6].value).toBe('€ 1.500');
    expect(buildBanknoteModel(theme, { value: 1500, color: '#e8b23a', accent: '#7a5a12' }).valueText).toBe('€ 1.500');
    expect(buildEventCardModel(theme, COMMUNITY_CARD).text).toContain('€ 50');

    const noCurrency = makeTheme('classic');
    noCurrency.labels.currency = '';
    expect(buildContractModel(noCurrency, STREET).rows[6].value).toBe('€ 60');
    expect(buildBanknoteModel(noCurrency, { value: 50, color: '#e8b23a', accent: '#7a5a12' }).valueText).toBe('€ 50');
  });

  it('accetta testi carta lunghi (~154 caratteri) senza alterarli', () => {
    expect(LONGEST_CARD_TEXT.length).toBe(154);
    for (const id of ['classic', 'cc'] as const) {
      const model = buildEventCardModel(makeTheme(id), { ...CHANCE_CARD, text: LONGEST_CARD_TEXT });
      expect(model.text).toBe(LONGEST_CARD_TEXT);
      expect(model.label.length).toBeGreaterThan(0);
      expect(model.footer).toContain('FAN EDITION');
    }
  });
});

/* -------------------------------------------------------------------------- */
/*                       Carte evento ad alta risoluzione                     */
/* -------------------------------------------------------------------------- */

describe('carte evento ad alta risoluzione', () => {
  it('usa texture 1200×1800 (2×) per le carte evento; contratti e dorsi restano 600×900', () => {
    expect(CARD_W).toBe(600);
    expect(CARD_H).toBe(900);
    expect(EVENT_CARD_SCALE).toBe(2);
    expect(EVENT_CARD_W).toBe(1200);
    expect(EVENT_CARD_H).toBe(1800);
    // stessa proporzione 2:3 del piano carta 3D
    expect(EVENT_CARD_W / EVENT_CARD_H).toBeCloseTo(CARD_W / CARD_H, 6);
    expect(EVENT_CARD_W % CARD_W).toBe(0);
    expect(EVENT_CARD_H % CARD_H).toBe(0);
  });

  it('riserva al testo un’area utile ampia con corpo e interlinea generosi', () => {
    for (const variant of ['classic', 'cc'] as const) {
      const body = eventCardBodyLayout(variant);
      expect(body.centerX).toBe(300);
      expect(body.maxWidth).toBeGreaterThanOrEqual(500);
      expect(body.maxHeight).toBeGreaterThanOrEqual(400);
      expect(body.maxLines).toBeGreaterThanOrEqual(9);
      expect(body.maxSize).toBeGreaterThanOrEqual(42);
      expect(body.lineHeight).toBeGreaterThanOrEqual(1.34);
      expect(body.minSize).toBeLessThanOrEqual(24);
      // il blocco resta dentro il pannello interno (pad <= 26) e sopra il glifo effetto (y ~ 676)
      expect(body.centerX - body.maxWidth / 2).toBeGreaterThanOrEqual(40);
      expect(body.centerX + body.maxWidth / 2).toBeLessThanOrEqual(560);
      expect(body.top).toBeGreaterThanOrEqual(220);
      expect(body.top + body.maxHeight).toBeLessThanOrEqual(640);
    }
  });

  it('il testo più lungo (~154 caratteri) entra senza troncamento con misura prudente', () => {
    // misura sintetica prudente: ~0.56×size per carattere (Georgia/Arial bold reali ~0.49–0.53)
    const synthetic = (size: number) => (s: string) => Array.from(s).length * size * 0.56;
    for (const variant of ['classic', 'cc'] as const) {
      const body = eventCardBodyLayout(variant);
      const fit = fitWrappedText(LONGEST_CARD_TEXT, synthetic, {
        maxWidth: body.maxWidth,
        maxHeight: body.maxHeight,
        maxLines: body.maxLines,
        maxSize: body.maxSize,
        minSize: body.minSize,
        lineHeight: body.lineHeight,
      });
      expect(fit.fits).toBe(true);
      expect(fit.truncated).toBe(false);
      expect(fit.lines.length).toBeLessThanOrEqual(body.maxLines);
      expect(fit.lines.length * fit.lineHeight).toBeLessThanOrEqual(body.maxHeight + 1e-6);
      expect(fit.size).toBeGreaterThanOrEqual(34);
    }
  });
});

/* -------------------------------------------------------------------------- */
/*                          Riconoscimento e sicurezza Node                   */
/* -------------------------------------------------------------------------- */

describe('dispatch carte e sicurezza Node', () => {
  it('distingue carte evento e caselle contratto', () => {
    expect(isGameCardLike(CHANCE_CARD)).toBe(true);
    expect(isGameCardLike(STREET)).toBe(false);
    expect(isGameCardLike(null)).toBe(false);
    expect(isSpaceLike(STREET)).toBe(true);
    expect(isSpaceLike(STATION)).toBe(true);
    expect(isSpaceLike(CHANCE_CARD)).toBe(false);
    expect(isSpaceLike(CHANCE_SPACE)).toBe(true);
    expect(isGameCardLike(CHANCE_SPACE)).toBe(false);
  });

  it('importare il modulo in Node è sicuro; creare texture senza canvas lancia un errore chiaro', () => {
    expect(typeof createThemeArt).toBe('function');
    expect(typeof getCachedThemeArt).toBe('function');
    expect(() => createThemeArt(makeTheme('classic'))).toThrow(/Canvas 2D non disponibile/);
    expect(() => getCachedThemeArt(makeTheme('cc'), { size: 2048 })).toThrow(/Canvas 2D/);
  });

  it('mulberry32 è deterministico', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const seqA = [a(), a(), a()];
    const seqB = [b(), b(), b()];
    expect(seqA).toEqual(seqB);
    for (const v of seqA) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});
