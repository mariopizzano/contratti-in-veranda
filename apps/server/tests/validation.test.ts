import { describe, expect, it } from 'vitest';
import { DEFAULT_ROOM_SETTINGS, DEFAULT_ROOM_OPTIONS, TOKEN_IDS } from '@monopoly/protocol';
import {
  defaultGuestName,
  generateRoomCode,
  isValidRoomCode,
  normalizeRoomCode,
  ROOM_CODE_ALPHABET,
  sanitizeName,
  validateDisplayName,
} from '../src/names.js';
import {
  gameCommandSchema,
  mergeRoomSettings,
  parseGameCommand,
  parseTokenId,
  roomSettingsPatchSchema,
  roomSettingsSchema,
} from '../src/validation.js';

describe('codici stanza', () => {
  it('genera codici di 6 caratteri dall\'alfabeto consentito', () => {
    const taken = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const code = generateRoomCode((candidate) => taken.has(candidate));
      expect(code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
      expect(taken.has(code)).toBe(false);
      taken.add(code);
    }
  });

  it('esclude i caratteri ambigui 0, 1, I, O', () => {
    for (const ch of ['0', '1', 'I', 'O']) {
      expect(ROOM_CODE_ALPHABET.includes(ch)).toBe(false);
    }
    expect(ROOM_CODE_ALPHABET.length).toBe(32);
  });

  it('normalizza e valida i codici', () => {
    expect(normalizeRoomCode('  abcd23 ')).toBe('ABCD23');
    expect(isValidRoomCode('ABCD23')).toBe(true);
    expect(isValidRoomCode('ABCD2')).toBe(false);
    expect(isValidRoomCode('ABCDEF')).toBe(true);
    expect(isValidRoomCode('ABCDEI')).toBe(false);
    expect(isValidRoomCode('ABCDE0')).toBe(false);
    expect(isValidRoomCode('ABCDEO')).toBe(false);
    expect(isValidRoomCode('abcd23')).toBe(false);
    expect(isValidRoomCode('ABC 23')).toBe(false);
  });
});

describe('nomi', () => {
  it('genera il nome ospite di default "Giocatore XXXX"', () => {
    for (let i = 0; i < 20; i++) {
      const name = defaultGuestName();
      expect(name).toMatch(/^Giocatore [A-Z2-9]{4}$/);
      expect(validateDisplayName(name)).toBe(name);
    }
  });

  it('sanitizza spazi, caratteri di controllo e parentesi angolari', () => {
    expect(sanitizeName('  Mario   Rossi  ')).toBe('Mario Rossi');
    expect(sanitizeName('Ma\u0000rio\u200b')).toBe('Ma rio');
    expect(sanitizeName('<script>alert(1)</script>')).not.toMatch(/[<>]/);
    expect(sanitizeName('Ann\u202ena')).toBe('Ann na');
    expect(sanitizeName(42)).toBe('');
  });

  it('valida la lunghezza 2..20 dopo la sanitizzazione', () => {
    expect(validateDisplayName('  A  ')).toBeNull();
    expect(validateDisplayName('AB')).toBe('AB');
    expect(validateDisplayName('a'.repeat(20))).toBe('a'.repeat(20));
    expect(validateDisplayName('a'.repeat(21))).toBeNull();
    expect(validateDisplayName('  ' + 'a'.repeat(20) + '  ')).toBe('a'.repeat(20));
    expect(validateDisplayName(undefined)).toBeNull();
    expect(validateDisplayName('😀😀')).toBe('😀😀');
    expect(validateDisplayName('😀'.repeat(21))).toBeNull();
  });
});

describe('token', () => {
  it('accetta solo gli 8 token del protocollo', () => {
    for (const token of TOKEN_IDS) expect(parseTokenId(token)).toBe(token);
    expect(parseTokenId('dinosaur')).toBeNull();
    expect(parseTokenId(null)).toBeNull();
    expect(parseTokenId(3)).toBeNull();
  });
});

describe('impostazioni stanza', () => {
  it('accetta i default', () => {
    const result = mergeRoomSettings(DEFAULT_ROOM_SETTINGS, undefined);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.settings).toEqual(DEFAULT_ROOM_SETTINGS);
    expect(DEFAULT_ROOM_SETTINGS.buildWithoutMonopoly).toBe(false);
    expect(DEFAULT_ROOM_OPTIONS.buildWithoutMonopoly).toBe(false);
  });

  it('buildWithoutMonopoly: default false, true accettato, non booleani rifiutati', () => {
    const patchTrue = mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { buildWithoutMonopoly: true });
    expect(patchTrue.ok).toBe(true);
    if (patchTrue.ok) expect(patchTrue.settings.buildWithoutMonopoly).toBe(true);

    const patchFalse = mergeRoomSettings(
      { ...DEFAULT_ROOM_SETTINGS, buildWithoutMonopoly: true },
      { buildWithoutMonopoly: false },
    );
    expect(patchFalse.ok).toBe(true);
    if (patchFalse.ok) expect(patchFalse.settings.buildWithoutMonopoly).toBe(false);

    // Una patch che non cita il campo non deve azzerarlo.
    const kept = mergeRoomSettings(
      { ...DEFAULT_ROOM_SETTINGS, buildWithoutMonopoly: true },
      { auction: false },
    );
    expect(kept.ok).toBe(true);
    if (kept.ok) {
      expect(kept.settings.buildWithoutMonopoly).toBe(true);
      expect(kept.settings.auction).toBe(false);
    }

    for (const invalid of ['yes', 'true', 1, 0, null, {}, []]) {
      const res = mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { buildWithoutMonopoly: invalid });
      expect(res.ok, `buildWithoutMonopoly=${JSON.stringify(invalid)}`).toBe(false);
    }
    expect(roomSettingsPatchSchema.safeParse({ buildWithoutMonopoly: true }).success).toBe(true);
    expect(roomSettingsPatchSchema.safeParse({ buildWithoutMonopoly: 'yes' }).success).toBe(false);
  });

  it('normalizza a false le stanze legacy senza buildWithoutMonopoly', () => {
    const legacy = { ...DEFAULT_ROOM_SETTINGS } as Record<string, unknown>;
    delete legacy.buildWithoutMonopoly;

    const parsed = roomSettingsSchema.safeParse(legacy);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.buildWithoutMonopoly).toBe(false);

    const merged = mergeRoomSettings(legacy as unknown as typeof DEFAULT_ROOM_SETTINGS, undefined);
    expect(merged.ok).toBe(true);
    if (merged.ok) expect(merged.settings.buildWithoutMonopoly).toBe(false);

    const patched = mergeRoomSettings(legacy as unknown as typeof DEFAULT_ROOM_SETTINGS, {
      startingCash: 2000,
    });
    expect(patched.ok).toBe(true);
    if (patched.ok) {
      expect(patched.settings.startingCash).toBe(2000);
      expect(patched.settings.buildWithoutMonopoly).toBe(false);
    }

    const legacyInvalid = { ...legacy, buildWithoutMonopoly: 'yes' };
    expect(roomSettingsSchema.safeParse(legacyInvalid).success).toBe(false);
    expect(mergeRoomSettings(legacyInvalid as unknown as typeof DEFAULT_ROOM_SETTINGS, undefined).ok).toBe(false);
  });

  it('valida maxPlayers 2..8', () => {
    for (const valid of [2, 3, 4, 5, 6, 7, 8]) {
      expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { maxPlayers: valid }).ok).toBe(true);
    }
    for (const invalid of [1, 9, 0, -2, 2.5, '4']) {
      expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { maxPlayers: invalid }).ok).toBe(false);
    }
  });

  it('valida startingCash 500..5000 multiplo di 50', () => {
    for (const valid of [500, 550, 1500, 4950, 5000]) {
      expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { startingCash: valid }).ok).toBe(true);
    }
    for (const invalid of [499, 450, 501, 1550 + 25, 5050, 0, -500, 1500.5, '1500']) {
      expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { startingCash: invalid }).ok).toBe(false);
    }
  });

  it('valida turnTimerSeconds tra 0/15/30/60/120', () => {
    for (const valid of [0, 15, 30, 60, 120]) {
      expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { turnTimerSeconds: valid }).ok).toBe(true);
    }
    for (const invalid of [1, 10, 45, 90, 180, -15, 15.5, '30']) {
      expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { turnTimerSeconds: invalid }).ok).toBe(false);
    }
  });

  it('valida auctionStartBid e auctionMinIncrement >= 1 interi', () => {
    expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { auctionStartBid: 1 }).ok).toBe(true);
    expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { auctionStartBid: 500 }).ok).toBe(true);
    expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { auctionStartBid: 0 }).ok).toBe(false);
    expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { auctionStartBid: -5 }).ok).toBe(false);
    expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { auctionStartBid: 1.5 }).ok).toBe(false);
    expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { auctionMinIncrement: 1 }).ok).toBe(true);
    expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { auctionMinIncrement: 0 }).ok).toBe(false);
    expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { auctionMinIncrement: -1 }).ok).toBe(false);
  });

  it('valida themeId e booleani', () => {
    expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { themeId: 'classic' }).ok).toBe(true);
    expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { themeId: 'cc' }).ok).toBe(true);
    expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { themeId: 'other' }).ok).toBe(false);
    expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { auction: false }).ok).toBe(true);
    expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { auction: 'yes' }).ok).toBe(false);
    expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { freeParkingJackpot: 1 }).ok).toBe(false);
    expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { doubleGoSalary: 'true' }).ok).toBe(false);
    expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { unlimitedBuildings: null }).ok).toBe(false);
  });

  it('ignora campi sconosciuti nella patch e non muta i default', () => {
    const snapshot = { ...DEFAULT_ROOM_SETTINGS };
    const result = mergeRoomSettings(DEFAULT_ROOM_SETTINGS, { startingCash: 2000, hacked: true });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.settings.startingCash).toBe(2000);
      expect((result.settings as unknown as Record<string, unknown>).hacked).toBeUndefined();
    }
    expect(DEFAULT_ROOM_SETTINGS).toEqual(snapshot);
  });

  it('rifiuta patch non oggetto', () => {
    expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, null).ok).toBe(false);
    expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, []).ok).toBe(false);
    expect(mergeRoomSettings(DEFAULT_ROOM_SETTINGS, 'x').ok).toBe(false);
    expect(roomSettingsPatchSchema.safeParse({ auction: true }).success).toBe(true);
    expect(DEFAULT_ROOM_OPTIONS.startingCash).toBe(1500);
  });
});

describe('comandi di gioco', () => {
  it('accetta tutti i comandi del protocollo', () => {
    const commands = [
      { type: 'ROLL_DICE' },
      { type: 'END_TURN' },
      { type: 'BUY_PROPERTY' },
      { type: 'DECLINE_PROPERTY' },
      { type: 'PLACE_BID', amount: 20 },
      { type: 'PASS_BID' },
      { type: 'RESOLVE_CARD' },
      { type: 'PAY_DEBT' },
      { type: 'DECLARE_BANKRUPTCY' },
      { type: 'PAY_JAIL_FINE' },
      { type: 'USE_JAIL_CARD' },
      { type: 'USE_JAIL_CARD', deck: 'chance' },
      { type: 'BUILD_HOUSE', spaceIndex: 1 },
      { type: 'SELL_HOUSE', spaceIndex: 39 },
      { type: 'MORTGAGE_PROPERTY', spaceIndex: 5 },
      { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 5 },
      {
        type: 'PROPOSE_TRADE',
        toPlayerId: 'player-2',
        give: { cash: 100, propertyIds: [1, 3], jailCards: 0 },
        receive: { cash: 0, propertyIds: [], jailCards: 1 },
      },
      { type: 'RESPOND_TRADE', tradeId: 't1', accept: true },
      { type: 'CANCEL_TRADE', tradeId: 't1' },
    ];
    for (const command of commands) {
      expect(parseGameCommand(command).ok, JSON.stringify(command)).toBe(true);
    }
    expect(gameCommandSchema.safeParse({ type: 'ROLL_DICE' }).success).toBe(true);
  });

  it('rifiuta comandi malformati', () => {
    const invalid = [
      null,
      undefined,
      'ROLL_DICE',
      {},
      { type: 'UNKNOWN' },
      { type: 'PLACE_BID' },
      { type: 'PLACE_BID', amount: 10.5 },
      { type: 'PLACE_BID', amount: -1 },
      { type: 'PLACE_BID', amount: '10' },
      { type: 'BUILD_HOUSE' },
      { type: 'BUILD_HOUSE', spaceIndex: 40 },
      { type: 'BUILD_HOUSE', spaceIndex: -1 },
      { type: 'USE_JAIL_CARD', deck: 'other' },
      {
        type: 'PROPOSE_TRADE',
        toPlayerId: 'x',
        give: { cash: -1, propertyIds: [], jailCards: 0 },
        receive: { cash: 0, propertyIds: [], jailCards: 0 },
      },
      {
        type: 'PROPOSE_TRADE',
        toPlayerId: '',
        give: { cash: 0, propertyIds: [], jailCards: 0 },
        receive: { cash: 0, propertyIds: [], jailCards: 0 },
      },
      { type: 'PROPOSE_TRADE', toPlayerId: 'x', give: { cash: 0, propertyIds: [], jailCards: 0 } },
      { type: 'RESPOND_TRADE', tradeId: 't1', accept: 'yes' },
      { type: 'CANCEL_TRADE', tradeId: '' },
    ];
    for (const command of invalid) {
      expect(parseGameCommand(command).ok, JSON.stringify(command)).toBe(false);
    }
  });
});
