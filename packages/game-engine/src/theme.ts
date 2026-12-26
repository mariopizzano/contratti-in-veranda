import { COLOR_GROUP_IDS, TOKEN_IDS } from '@monopoly/protocol';
import type {
  CardEffect,
  ColorGroupId,
  DeckId,
  SpaceType,
  Theme,
  ThemeLabels,
  ThemeSpace,
} from '@monopoly/protocol';
import { isRecord } from './internal';

/**
 * Validazione strutturale e semantica di un tema.
 * Restituisce un array di messaggi d'errore (vuoto se il tema è valido).
 */

const VALID_SPACE_TYPES: readonly SpaceType[] = [
  'go',
  'street',
  'community',
  'tax',
  'station',
  'chance',
  'jail',
  'utility',
  'free',
  'gotojail',
];

/** Disposizione classica delle caselle fisse (tutte le altre sono strade). */
const FIXED_LAYOUT: Record<number, SpaceType> = {
  0: 'go',
  2: 'community',
  4: 'tax',
  5: 'station',
  7: 'chance',
  10: 'jail',
  12: 'utility',
  15: 'station',
  17: 'community',
  20: 'free',
  22: 'chance',
  25: 'station',
  28: 'utility',
  30: 'gotojail',
  33: 'community',
  35: 'station',
  36: 'chance',
  38: 'tax',
};

/** Gruppi attesi per ciascuna strada nella disposizione classica. */
const STREET_GROUP_BY_INDEX: Record<number, ColorGroupId> = {
  1: 'brown',
  3: 'brown',
  6: 'lightblue',
  8: 'lightblue',
  9: 'lightblue',
  11: 'pink',
  13: 'pink',
  14: 'pink',
  16: 'orange',
  18: 'orange',
  19: 'orange',
  21: 'red',
  23: 'red',
  24: 'red',
  26: 'yellow',
  27: 'yellow',
  29: 'yellow',
  31: 'green',
  32: 'green',
  34: 'green',
  37: 'darkblue',
  39: 'darkblue',
};

const GROUP_SIZES: Record<ColorGroupId, number> = {
  brown: 2,
  lightblue: 3,
  pink: 3,
  orange: 3,
  red: 3,
  yellow: 3,
  green: 3,
  darkblue: 2,
};

const REQUIRED_BANKNOTES = [1, 5, 10, 20, 50, 100, 500] as const;

const LABEL_KEYS: readonly (keyof ThemeLabels)[] = [
  'currency',
  'go',
  'jail',
  'justVisiting',
  'freeParking',
  'goToJail',
  'chance',
  'communityChest',
  'incomeTax',
  'luxuryTax',
  'station',
  'utility',
  'salary',
];

const ART_PALETTE_KEYS = ['board', 'tile', 'ink', 'accent', 'ribbon'] as const;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

/** Testo esatto del disclaimer richiesto dal contratto per il tema classico. */
export const CLASSIC_DISCLAIMER =
  'Progetto fan privato non commerciale, non affiliato né sponsorizzato da Hasbro. MONOPOLY è un marchio registrato di Hasbro.';

function validateDeed(
  deed: unknown,
  expectedKind: 'street' | 'station' | 'utility',
  where: string,
  errors: string[],
): void {
  if (!isRecord(deed)) {
    errors.push(`${where}: deed mancante`);
    return;
  }
  if (deed.kind !== expectedKind) {
    errors.push(`${where}: deed.kind atteso '${expectedKind}', trovato '${String(deed.kind)}'`);
    // continuiamo a validare i campi comuni per dare messaggi completi
  }
  if (!isPositiveInt(deed.price)) {
    errors.push(`${where}: deed.price deve essere un intero positivo`);
  }
  if (!isNonNegativeInt(deed.mortgage)) {
    errors.push(`${where}: deed.mortgage deve essere un intero >= 0`);
  }
  if (expectedKind === 'street') {
    if (!Array.isArray(deed.rent) || deed.rent.length !== 6) {
      errors.push(`${where}: deed.rent deve avere 6 valori [base, 1..4 case, albergo]`);
    } else {
      deed.rent.forEach((r: unknown, i: number) => {
        if (!isNonNegativeInt(r)) errors.push(`${where}: deed.rent[${i}] deve essere un intero >= 0`);
      });
    }
    if (!isPositiveInt(deed.houseCost)) {
      errors.push(`${where}: deed.houseCost deve essere un intero positivo`);
    }
  } else if (expectedKind === 'station') {
    if (!Array.isArray(deed.rent) || deed.rent.length !== 4) {
      errors.push(`${where}: deed.rent deve avere 4 valori [1..4 stazioni]`);
    } else {
      deed.rent.forEach((r: unknown, i: number) => {
        if (!isNonNegativeInt(r)) errors.push(`${where}: deed.rent[${i}] deve essere un intero >= 0`);
      });
    }
  } else {
    if (!Array.isArray(deed.multipliers) || deed.multipliers.length !== 2) {
      errors.push(`${where}: deed.multipliers deve avere 2 valori [1 società, 2 società]`);
    } else {
      deed.multipliers.forEach((m: unknown, i: number) => {
        if (!isPositiveInt(m)) errors.push(`${where}: deed.multipliers[${i}] deve essere un intero positivo`);
      });
    }
  }
}

function validateCardEffect(effect: unknown): string | null {
  if (!isRecord(effect)) return 'effect mancante o non valido';
  const type = effect.type;
  switch (type) {
    case 'advance': {
      if (typeof effect.to !== 'number' || !Number.isInteger(effect.to) || effect.to < 0 || effect.to > 39) {
        return "advance: 'to' deve essere un intero tra 0 e 39";
      }
      if (effect.collectGo !== undefined && typeof effect.collectGo !== 'boolean') {
        return "advance: 'collectGo' deve essere booleano";
      }
      return null;
    }
    case 'advanceNearest': {
      if (effect.kind !== 'station' && effect.kind !== 'utility') {
        return "advanceNearest: 'kind' deve essere 'station' o 'utility'";
      }
      if (!isPositiveInt(effect.rentMultiplier)) {
        return "advanceNearest: 'rentMultiplier' deve essere un intero positivo";
      }
      return null;
    }
    case 'goBack': {
      if (typeof effect.steps !== 'number' || !Number.isInteger(effect.steps) || effect.steps <= 0 || effect.steps >= 40) {
        return "goBack: 'steps' deve essere un intero tra 1 e 39";
      }
      return null;
    }
    case 'goToJail':
    case 'jailFree':
      return null;
    case 'collect':
    case 'pay':
    case 'collectEach':
    case 'payEach': {
      if (typeof effect.amount !== 'number' || !Number.isInteger(effect.amount) || effect.amount <= 0) {
        return `${String(type)}: 'amount' deve essere un intero positivo`;
      }
      return null;
    }
    case 'repairs': {
      if (typeof effect.perHouse !== 'number' || !Number.isInteger(effect.perHouse) || effect.perHouse < 0) {
        return "repairs: 'perHouse' deve essere un intero >= 0";
      }
      if (typeof effect.perHotel !== 'number' || !Number.isInteger(effect.perHotel) || effect.perHotel < 0) {
        return "repairs: 'perHotel' deve essere un intero >= 0";
      }
      return null;
    }
    default:
      return `tipo di effetto sconosciuto '${String(type)}'`;
  }
}

function validateCards(theme: Theme, errors: string[]): void {
  const cards = (theme as { cards?: unknown }).cards;
  if (!isRecord(cards)) {
    errors.push('cards: oggetto mancante');
    return;
  }
  const globalIds = new Set<string>();
  const decks: DeckId[] = ['chance', 'community'];
  for (const deckId of decks) {
    const list = cards[deckId];
    if (!Array.isArray(list)) {
      errors.push(`cards.${deckId}: deve essere un array di 16 carte`);
      continue;
    }
    if (list.length !== 16) {
      errors.push(`cards.${deckId}: attese 16 carte, trovate ${list.length}`);
    }
    list.forEach((card: unknown, i: number) => {
      const where = `cards.${deckId}[${i}]`;
      if (!isRecord(card)) {
        errors.push(`${where}: carta non valida`);
        return;
      }
      if (!isNonEmptyString(card.id)) {
        errors.push(`${where}: id mancante`);
      } else {
        if (globalIds.has(card.id)) errors.push(`${where}: id carta duplicato '${card.id}'`);
        globalIds.add(card.id);
      }
      if (card.deck !== deckId) {
        errors.push(`${where}: deck '${String(card.deck)}' non coerente (atteso '${deckId}')`);
      }
      if (!isNonEmptyString(card.text)) {
        errors.push(`${where}: testo carta mancante`);
      }
      const effectError = validateCardEffect(card.effect);
      if (effectError) errors.push(`${where} (${String(card.id ?? '?')}): ${effectError}`);
    });
  }
}

function validateSpaces(theme: Theme, errors: string[]): void {
  const spaces = (theme as { spaces?: unknown }).spaces;
  if (!Array.isArray(spaces)) {
    errors.push('spaces: deve essere un array di 40 caselle');
    return;
  }
  if (spaces.length !== 40) {
    errors.push(`spaces: attese 40 caselle, trovate ${spaces.length}`);
  }

  let streetCount = 0;
  let stationCount = 0;
  let utilityCount = 0;
  let deedCount = 0;
  const groupCounts: Record<string, number> = {};

  for (let i = 0; i < spaces.length; i++) {
    const space = spaces[i] as unknown;
    const where = `spaces[${i}]`;
    if (!isRecord(space)) {
      errors.push(`${where}: casella non valida`);
      continue;
    }
    const s = space as unknown as ThemeSpace;

    if (typeof s.index !== 'number' || !Number.isInteger(s.index) || s.index < 0 || s.index > 39) {
      errors.push(`${where}: index non valido (${String(s.index)})`);
    } else if (s.index !== i) {
      errors.push(`${where}: index ${s.index} non allineato alla posizione ${i}`);
    }
    if (!isNonEmptyString(s.name)) {
      errors.push(`${where}: nome mancante`);
    }
    if (!VALID_SPACE_TYPES.includes(s.type)) {
      errors.push(`${where}: tipo casella non valido '${String(s.type)}'`);
      continue;
    }

    const fixedType = FIXED_LAYOUT[i];
    const expectedType: SpaceType = fixedType ?? 'street';
    if (s.type !== expectedType) {
      errors.push(`${where} (${String(s.name ?? '?')}): tipo atteso '${expectedType}' nella disposizione classica, trovato '${s.type}'`);
      // proseguiamo con il tipo effettivo per validare il resto
    }

    if (s.deed !== undefined) deedCount++;

    if (s.type === 'street') {
      streetCount++;
      const expectedGroup = STREET_GROUP_BY_INDEX[i];
      if (expectedGroup === undefined) {
        errors.push(`${where}: strada in posizione non prevista dalla disposizione classica`);
      }
      if (!isNonEmptyString(s.group) || !(COLOR_GROUP_IDS as string[]).includes(s.group)) {
        errors.push(`${where}: gruppo mancante o non valido '${String(s.group)}'`);
      } else {
        groupCounts[s.group] = (groupCounts[s.group] ?? 0) + 1;
        if (expectedGroup !== undefined && s.group !== expectedGroup) {
          errors.push(`${where}: gruppo atteso '${expectedGroup}', trovato '${s.group}'`);
        }
      }
      validateDeed(s.deed, 'street', where, errors);
    } else if (s.type === 'station') {
      stationCount++;
      if (s.group !== undefined) errors.push(`${where}: una stazione non può avere gruppo`);
      validateDeed(s.deed, 'station', where, errors);
    } else if (s.type === 'utility') {
      utilityCount++;
      if (s.group !== undefined) errors.push(`${where}: una società non può avere gruppo`);
      validateDeed(s.deed, 'utility', where, errors);
    } else {
      if (s.deed !== undefined) errors.push(`${where}: deed non consentito su una casella '${s.type}'`);
      if (s.group !== undefined) errors.push(`${where}: group non consentito su una casella '${s.type}'`);
    }

    if (s.type === 'tax') {
      if (!isPositiveInt(s.taxAmount)) {
        errors.push(`${where}: taxAmount deve essere un intero positivo per una casella tassa`);
      }
    } else if (s.taxAmount !== undefined) {
      errors.push(`${where}: taxAmount non consentito su una casella '${s.type}'`);
    }

    if (s.type === 'chance' || s.type === 'community') {
      if (s.deck !== s.type) {
        errors.push(`${where}: deck atteso '${s.type}', trovato '${String(s.deck)}'`);
      }
    } else if (s.deck !== undefined) {
      errors.push(`${where}: deck non consentito su una casella '${s.type}'`);
    }
  }

  if (streetCount !== 22) errors.push(`spaces: attese 22 strade, trovate ${streetCount}`);
  if (stationCount !== 4) errors.push(`spaces: attese 4 stazioni, trovate ${stationCount}`);
  if (utilityCount !== 2) errors.push(`spaces: attese 2 società, trovate ${utilityCount}`);
  if (deedCount !== 28) errors.push(`spaces: attesi 28 deed (22 strade + 4 stazioni + 2 società), trovati ${deedCount}`);

  for (const groupId of COLOR_GROUP_IDS) {
    const expected = GROUP_SIZES[groupId];
    const found = groupCounts[groupId] ?? 0;
    if (found !== expected) {
      errors.push(`spaces: gruppo '${groupId}' deve avere ${expected} strade, trovate ${found}`);
    }
  }
}

function validateGroups(theme: Theme, errors: string[]): void {
  const groups = (theme as { groups?: unknown }).groups;
  if (!isRecord(groups)) {
    errors.push('groups: oggetto mancante');
    return;
  }
  const keys = Object.keys(groups);
  for (const key of keys) {
    if (!(COLOR_GROUP_IDS as string[]).includes(key)) {
      errors.push(`groups: gruppo sconosciuto '${key}'`);
    }
  }
  for (const groupId of COLOR_GROUP_IDS) {
    const group = groups[groupId];
    const where = `groups.${groupId}`;
    if (!isRecord(group)) {
      errors.push(`${where}: gruppo mancante`);
      continue;
    }
    if (group.id !== groupId) errors.push(`${where}: id '${String(group.id)}' non coerente`);
    if (!isNonEmptyString(group.name)) errors.push(`${where}: nome mancante`);
    if (!isNonEmptyString(group.color)) errors.push(`${where}: colore mancante`);
    if (!isNonEmptyString(group.textColor)) errors.push(`${where}: textColor mancante`);
  }
}

function validateTokens(theme: Theme, errors: string[]): void {
  const tokens = (theme as { tokens?: unknown }).tokens;
  if (!Array.isArray(tokens)) {
    errors.push('tokens: deve essere un array di 8 pedine');
    return;
  }
  if (tokens.length !== 8) errors.push(`tokens: attese 8 pedine, trovate ${tokens.length}`);
  const seen = new Set<string>();
  tokens.forEach((token: unknown, i: number) => {
    const where = `tokens[${i}]`;
    if (!isRecord(token)) {
      errors.push(`${where}: pedina non valida`);
      return;
    }
    if (typeof token.id !== 'string' || !(TOKEN_IDS as readonly string[]).includes(token.id)) {
      errors.push(`${where}: id pedina non valido '${String(token.id)}'`);
      return;
    }
    if (seen.has(token.id)) errors.push(`${where}: pedina duplicata '${token.id}'`);
    seen.add(token.id);
    if (!isNonEmptyString(token.name)) errors.push(`${where}: nome pedina mancante`);
  });
  const missing = TOKEN_IDS.filter((id) => !seen.has(id));
  if (missing.length > 0) errors.push(`tokens: pedine mancanti: ${missing.join(', ')}`);
}

function validateBanknotes(theme: Theme, errors: string[]): void {
  const banknotes = (theme as { banknotes?: unknown }).banknotes;
  if (!Array.isArray(banknotes)) {
    errors.push('banknotes: deve essere un array di banconote');
    return;
  }
  const values: number[] = [];
  banknotes.forEach((note: unknown, i: number) => {
    const where = `banknotes[${i}]`;
    if (!isRecord(note)) {
      errors.push(`${where}: banconota non valida`);
      return;
    }
    if (typeof note.value !== 'number' || !Number.isInteger(note.value) || note.value <= 0) {
      errors.push(`${where}: taglio non valido (${String(note.value)})`);
    } else {
      if (values.includes(note.value)) errors.push(`${where}: taglio duplicato ${note.value}`);
      values.push(note.value);
      if (!(REQUIRED_BANKNOTES as readonly number[]).includes(note.value)) {
        errors.push(`${where}: taglio ${note.value} non previsto (attesi 1,5,10,20,50,100,500)`);
      }
    }
    if (!isNonEmptyString(note.color)) errors.push(`${where}: color mancante`);
    if (!isNonEmptyString(note.accent)) errors.push(`${where}: accent mancante`);
  });
  const missing = REQUIRED_BANKNOTES.filter((v) => !values.includes(v));
  if (missing.length > 0) {
    errors.push(`banknotes: tagli mancanti: ${missing.join(', ')}`);
  }
  if (values.length !== REQUIRED_BANKNOTES.length) {
    errors.push(`banknotes: attesi 7 tagli (1,5,10,20,50,100,500), trovati ${values.length}`);
  }
}

function validateLabelsAndArt(theme: Theme, errors: string[]): void {
  const labels = (theme as { labels?: unknown }).labels;
  if (!isRecord(labels)) {
    errors.push('labels: oggetto mancante');
  } else {
    for (const key of LABEL_KEYS) {
      if (key === 'currency') continue;
      if (!isNonEmptyString(labels[key])) errors.push(`labels.${key}: testo mancante`);
    }
    if (labels.currency !== '€') {
      errors.push(`labels.currency: deve essere esattamente "€", trovato ${JSON.stringify(labels.currency)}`);
    }
  }
  const art = (theme as { art?: unknown }).art;
  if (!isRecord(art)) {
    errors.push('art: oggetto mancante');
  } else {
    if (!isRecord(art.palette)) {
      errors.push('art.palette: oggetto mancante');
    } else {
      for (const key of ART_PALETTE_KEYS) {
        if (!isNonEmptyString(art.palette[key])) errors.push(`art.palette.${key}: colore mancante`);
      }
    }
    if (!isNonEmptyString(art.centerTitle)) errors.push('art.centerTitle: testo mancante');
    if (!isNonEmptyString(art.cardBackMark)) errors.push('art.cardBackMark: testo mancante');
    if (!isNonEmptyString(art.disclaimer)) {
      errors.push('art.disclaimer: testo mancante');
    } else if (theme.id === 'classic' && !art.disclaimer.includes(CLASSIC_DISCLAIMER)) {
      errors.push(
        `art.disclaimer: per il tema classic deve contenere il testo richiesto dal contratto: "${CLASSIC_DISCLAIMER}"`,
      );
    }
  }
}

/**
 * Valida un tema secondo il contratto (sezione 1) e le regole del motore.
 * Restituisce un array di errori leggibili; vuoto se valido.
 */
export function validateTheme(theme: Theme): string[] {
  const errors: string[] = [];
  if (!isRecord(theme)) return ['Tema mancante o non valido'];

  if (theme.id !== 'classic' && theme.id !== 'cc') {
    errors.push(`id tema non valido '${String(theme.id)}' (attesi 'classic' o 'cc')`);
  }
  if (!isNonEmptyString(theme.name)) errors.push('name: nome tema mancante');

  validateSpaces(theme, errors);
  validateGroups(theme, errors);
  validateCards(theme, errors);
  validateTokens(theme, errors);
  validateBanknotes(theme, errors);
  validateLabelsAndArt(theme, errors);

  return errors;
}

/** Accesso sicuro a una casella del tema (per indici validi 0..39). */
export function getSpace(theme: Theme, index: number): ThemeSpace | undefined {
  if (!Number.isInteger(index) || index < 0 || index >= theme.spaces.length) return undefined;
  return theme.spaces[index];
}
