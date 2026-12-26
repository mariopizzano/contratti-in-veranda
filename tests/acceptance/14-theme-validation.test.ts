import { describe, expect, it } from 'vitest';
import { validateTheme } from '@monopoly/game-engine';
import { classicTheme, ccTheme } from '@monopoly/themes';
import type { Theme } from '@monopoly/protocol';
import { clone, fixtureTheme } from './helpers';

function broken(mutate: (theme: any) => void): string[] {
  const copy = clone(fixtureTheme) as any;
  mutate(copy);
  return validateTheme(copy as Theme);
}

describe('validateTheme', () => {
  it('accetta il tema fixture sintetico (nessun errore) e non lo muta', () => {
    const before = clone(fixtureTheme);
    expect(validateTheme(fixtureTheme)).toEqual([]);
    expect(fixtureTheme).toEqual(before);
  });

  it('accetta i temi reali classicTheme e ccTheme di @monopoly/themes (nessun errore)', () => {
    // Test stringente: se A1/A2 hanno ancora il placeholder, questo fallisce di proposito.
    const classicErrors = validateTheme(classicTheme);
    expect(classicErrors, `classicTheme: ${classicErrors.join('; ')}`).toEqual([]);

    const ccErrors = validateTheme(ccTheme);
    expect(ccErrors, `ccTheme: ${ccErrors.join('; ')}`).toEqual([]);
  });

  it('rifiuta un tema con un numero di caselle diverso da 40 o con indici fuori ordine', () => {
    expect(broken((t) => t.spaces.pop()).length).toBeGreaterThan(0);
    expect(broken((t) => t.spaces.push({ index: 40, type: 'free', name: 'Extra' })).length).toBeGreaterThan(0);
    expect(broken((t) => t.spaces.splice(5, 1)).length).toBeGreaterThan(0);
    expect(
      broken((t) => {
        // Indici duplicati / non coerenti con la posizione.
        t.spaces[0].index = 1;
      }).length,
    ).toBeGreaterThan(0);
  });

  it('rifiuta un layout non classico delle caselle speciali', () => {
    expect(broken((t) => (t.spaces[0].type = 'free')).length).toBeGreaterThan(0);
    expect(broken((t) => (t.spaces[10].type = 'go')).length).toBeGreaterThan(0);
    expect(broken((t) => (t.spaces[20].type = 'go')).length).toBeGreaterThan(0);
    expect(broken((t) => (t.spaces[30].type = 'free')).length).toBeGreaterThan(0);
    expect(broken((t) => (t.spaces[2].type = 'chance')).length).toBeGreaterThan(0);
    expect(broken((t) => (t.spaces[7].type = 'community')).length).toBeGreaterThan(0);
    expect(broken((t) => (t.spaces[5].type = 'street')).length).toBeGreaterThan(0);
    expect(broken((t) => (t.spaces[12].type = 'station')).length).toBeGreaterThan(0);
  });

  it('rifiuta strade senza deed corretto o senza gruppo; i gruppi devono avere 2/3/3/3/3/3/3/2 strade', () => {
    expect(broken((t) => delete t.spaces[1].deed).length).toBeGreaterThan(0);
    expect(broken((t) => delete t.spaces[1].group).length).toBeGreaterThan(0);
    expect(broken((t) => (t.spaces[1].deed.kind = 'station')).length).toBeGreaterThan(0);
    expect(broken((t) => (t.spaces[5].deed.kind = 'street')).length).toBeGreaterThan(0);
    expect(broken((t) => (t.spaces[12].deed.kind = 'street')).length).toBeGreaterThan(0);
    // Un gruppo con 1 strada (brown) e un altro con 4 (lightblue).
    expect(broken((t) => (t.spaces[3].group = 'lightblue')).length).toBeGreaterThan(0);
    // Un gruppo con 3 strade (brown) e uno con 2 (pink).
    expect(broken((t) => (t.spaces[11].group = 'brown')).length).toBeGreaterThan(0);
  });

  it('rifiuta caselle tassa senza taxAmount valido, carte senza deck o con deck sbagliato', () => {
    expect(broken((t) => delete t.spaces[4].taxAmount).length).toBeGreaterThan(0);
    expect(broken((t) => (t.spaces[38].taxAmount = undefined)).length).toBeGreaterThan(0);
    expect(broken((t) => (t.spaces[4].taxAmount = -200)).length).toBeGreaterThan(0);
    expect(broken((t) => delete t.spaces[7].deck).length).toBeGreaterThan(0);
    expect(broken((t) => (t.spaces[2].deck = 'chance')).length).toBeGreaterThan(0);
    expect(broken((t) => (t.spaces[7].deck = 'community')).length).toBeGreaterThan(0);
  });

  it('rifiuta mazzi con numero di carte diverso da 16, id duplicati, deck incoerente o effetto non valido', () => {
    expect(broken((t) => t.cards.chance.pop()).length).toBeGreaterThan(0);
    expect(broken((t) => t.cards.community.pop()).length).toBeGreaterThan(0);
    expect(broken((t) => t.cards.chance.push(clone(t.cards.chance[0]))).length).toBeGreaterThan(0);
    expect(
      broken((t) => {
        // id duplicato (stessa carta con id della prima).
        t.cards.community[1].id = t.cards.community[0].id;
      }).length,
    ).toBeGreaterThan(0);
    expect(broken((t) => (t.cards.chance[0].deck = 'community')).length).toBeGreaterThan(0);
    expect(broken((t) => (t.cards.community[0].deck = 'chance')).length).toBeGreaterThan(0);
    expect(
      broken((t) => {
        t.cards.chance[0].effect = { type: 'advance' }; // manca `to`
      }).length,
    ).toBeGreaterThan(0);
    expect(
      broken((t) => {
        t.cards.chance[0].effect = { type: 'effettoSconosciuto' };
      }).length,
    ).toBeGreaterThan(0);
    expect(
      broken((t) => {
        t.cards.chance[0].text = '';
      }).length,
    ).toBeGreaterThan(0);
  });

  it('rifiuta gruppi mancanti, token mancanti/duplicati, banconote non conformi', () => {
    expect(broken((t) => delete t.groups.brown).length).toBeGreaterThan(0);
    expect(broken((t) => (t.groups.brown.color = '')).length).toBeGreaterThan(0);

    expect(broken((t) => t.tokens.pop()).length).toBeGreaterThan(0);
    expect(
      broken((t) => {
        t.tokens[1].id = t.tokens[0].id;
      }).length,
    ).toBeGreaterThan(0);

    expect(broken((t) => t.banknotes.pop()).length).toBeGreaterThan(0);
    expect(broken((t) => (t.banknotes[6].value = 1000)).length).toBeGreaterThan(0);
    expect(broken((t) => (t.banknotes[0].value = 2)).length).toBeGreaterThan(0);
  });

  it('rifiuta etichette mancanti o vuote (es. currency rimossa)', () => {
    expect(broken((t) => delete t.labels.currency).length).toBeGreaterThan(0);
    expect(broken((t) => (t.labels.currency = '')).length).toBeGreaterThan(0);
    expect(broken((t) => delete t.labels.go).length).toBeGreaterThan(0);
  });

  it('rifiuta disclaimer mancante o vuoto', () => {
    expect(broken((t) => (t.art.disclaimer = '')).length).toBeGreaterThan(0);
    expect(broken((t) => delete t.art.disclaimer).length).toBeGreaterThan(0);
  });

  it('rifiuta valuta diversa da € (§1: labels.currency deve essere "€")', () => {
    expect(broken((t) => (t.labels.currency = '$')).length).toBeGreaterThan(0);
    expect(broken((t) => (t.labels.currency = 'M')).length).toBeGreaterThan(0);
  });

  it('rifiuta importi non interi in prezzi, ipoteche e tasse (§1: importi interi)', () => {
    // Gap noto del motore: validateTheme accetta numeri frazionari.
    expect(broken((t) => (t.spaces[1].deed.price = 60.5)).length).toBeGreaterThan(0);
    expect(broken((t) => (t.spaces[5].deed.mortgage = 100.25)).length).toBeGreaterThan(0);
    expect(broken((t) => (t.spaces[4].taxAmount = 200.5)).length).toBeGreaterThan(0);
  });

  it('per un tema classico pretende il testo esatto del disclaimer (§1)', () => {
    // Gap noto del motore: validateTheme accetta qualsiasi disclaimer non vuoto.
    expect(
      broken((t) => {
        t.art.disclaimer = 'Disclaimer qualsiasi senza il testo richiesto.';
      }).length,
    ).toBeGreaterThan(0);
  });

  it('restituisce un array di messaggi non vuoti per ogni errore', () => {
    const errors = broken((t) => {
      t.spaces.pop();
      t.spaces.pop();
      t.cards.chance.pop();
      t.tokens.pop();
    });
    expect(Array.isArray(errors)).toBe(true);
    expect(errors.length).toBeGreaterThanOrEqual(4);
    for (const message of errors) {
      expect(typeof message).toBe('string');
      expect(message.trim().length).toBeGreaterThan(0);
    }
  });
});

describe('Temi reali — dati di contratto §1', () => {
  it('classicTheme e ccTheme hanno 40 caselle, 16+16 carte, 8 gruppi/token, banconote 1..500 e valuta €', () => {
    for (const [label, theme] of [
      ['classicTheme', classicTheme],
      ['ccTheme', ccTheme],
    ] as const) {
      expect(theme.spaces, `${label}: caselle`).toHaveLength(40);
      expect(theme.spaces.map((s) => s.index), `${label}: indici 0..39`).toEqual(
        Array.from({ length: 40 }, (_, i) => i),
      );
      expect(theme.cards.chance, `${label}: carte chance`).toHaveLength(16);
      expect(theme.cards.community, `${label}: carte community`).toHaveLength(16);
      expect(new Set([...theme.cards.chance, ...theme.cards.community].map((c) => c.id)).size).toBe(32);
      expect(theme.tokens, `${label}: token`).toHaveLength(8);
      expect(Object.keys(theme.groups), `${label}: gruppi`).toHaveLength(8);
      expect(
        [...theme.banknotes.map((b) => b.value)].sort((a, b) => a - b),
        `${label}: tagli banconote`,
      ).toEqual([1, 5, 10, 20, 50, 100, 500]);
      expect(theme.labels.currency, `${label}: valuta`).toBe('€');
    }
    expect(classicTheme.art.disclaimer).toBe(
      'Progetto fan privato non commerciale, non affiliato né sponsorizzato da Hasbro. MONOPOLY è un marchio registrato di Hasbro.',
    );
  });
});
