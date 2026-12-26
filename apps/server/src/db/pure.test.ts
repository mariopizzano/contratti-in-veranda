import { describe, expect, it } from 'vitest';
import type { MatchSummary } from '@monopoly/protocol';
import {
  ACCOUNT_COOKIE,
  AUTH_SESSION_MAX_AGE_SECONDS,
  AUTH_SESSION_TTL_MS,
  MAGIC_LINK_TTL_MS,
  authSessionExpiry,
  buildMagicLinkUrl,
  computeWinRate,
  generateToken,
  hashToken,
  isExpired,
  isValidEmail,
  magicLinkExpiry,
  normalizeEmail,
  normalizePublicUrl,
  normalizeThemeId,
  normalizeTokenId,
  sanitizeMatchSummary,
  summaryFromPlayerRows,
  toAccountInfo,
  toMillis,
} from './pure.js';
import { loadMigrations, DEFAULT_MIGRATIONS_DIR } from './migrate.js';
import type { AccountRow, MatchPlayerRow, MatchRow } from './types.js';

const sampleSummary: MatchSummary = {
  id: 'match-1',
  themeId: 'classic',
  finishedAt: 1_700_000_000_000,
  players: [
    { playerId: 'p1', name: 'Alice', tokenId: 'car', cash: 1200, netWorth: 3400, winner: true },
    { playerId: 'p2', name: 'Bob', tokenId: 'dog', cash: 0, netWorth: 900, winner: false },
  ],
};

describe('email: validazione e normalizzazione', () => {
  it('normalizza maiuscole e spazi', () => {
    expect(normalizeEmail('  Mario.Rossi@Example.COM ')).toBe('mario.rossi@example.com');
  });

  it('accetta email valide comuni', () => {
    for (const email of [
      'mario@example.com',
      'mario.rossi+monopoly@sub.example.co.uk',
      'a_b-c@d.io',
      'x@example.travel',
    ]) {
      expect(normalizeEmail(email)).toBe(email);
    }
  });

  it('rifiuta input non validi', () => {
    for (const raw of [
      null,
      undefined,
      123,
      '',
      '   ',
      'non-valida',
      'mario@',
      '@example.com',
      'mario@example',
      'mario@@example.com',
      'ma rio@example.com',
      'mario@example..com',
      'mario@-example.com',
      'mario@example.c',
      'mario@example.123',
      '.mario@example.com',
      'mario.@example.com',
      'mario..rossi@example.com',
      `${'a'.repeat(65)}@example.com`,
      `a@${'b'.repeat(250)}.com`,
    ]) {
      expect(normalizeEmail(raw), `dovrebbe rifiutare ${String(raw)}`).toBeNull();
    }
    expect(isValidEmail('mario@example.com')).toBe(true);
    expect(isValidEmail('Mario@Example.com')).toBe(true);
  });
});

describe('token, hash e scadenze', () => {
  it('genera token casuali base64url da 32 byte (43 caratteri) unici', () => {
    const a = generateToken();
    const b = generateToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(b).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
    expect(generateToken(16)).toHaveLength(22);
    // dimensioni fuori range ricadono sul default sicuro
    expect(generateToken(4)).toHaveLength(43);
  });

  it('hashToken è SHA-256 esadecimale deterministico', () => {
    expect(hashToken('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(hashToken('token-1')).toBe(hashToken('token-1'));
    expect(hashToken('token-1')).not.toBe(hashToken('token-2'));
    expect(hashToken('x')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('scadenze: magic link 15 minuti, sessione account 30 giorni', () => {
    const now = 1_700_000_000_000;
    expect(magicLinkExpiry(now).getTime()).toBe(now + 15 * 60 * 1000);
    expect(magicLinkExpiry(now).getTime()).toBe(now + MAGIC_LINK_TTL_MS);
    expect(authSessionExpiry(now).getTime()).toBe(now + 30 * 24 * 60 * 60 * 1000);
    expect(authSessionExpiry(now).getTime()).toBe(now + AUTH_SESSION_TTL_MS);
    expect(AUTH_SESSION_MAX_AGE_SECONDS).toBe(30 * 24 * 60 * 60);
    expect(ACCOUNT_COOKIE).toBe('mono_account');
  });

  it('isExpired e toMillis gestiscono Date, ISO e numeri', () => {
    const now = 1_700_000_000_000;
    expect(isExpired(new Date(now + 1000), now)).toBe(false);
    expect(isExpired(new Date(now), now)).toBe(true);
    expect(isExpired(new Date(now - 1), now)).toBe(true);
    expect(isExpired(new Date(now + 1000).toISOString(), now)).toBe(false);
    expect(isExpired(now + 1000, now)).toBe(false);
    expect(isExpired('non-una-data', now)).toBe(true);
    expect(toMillis(new Date(5))).toBe(5);
    expect(toMillis('invalid')).toBe(0);
    expect(toMillis(null)).toBe(0);
  });

  it('costruisce il link di verifica con PUBLIC_URL normalizzato', () => {
    expect(normalizePublicUrl('https://monopoly.example/')).toBe('https://monopoly.example');
    expect(normalizePublicUrl('https://monopoly.example///')).toBe('https://monopoly.example');
    expect(normalizePublicUrl('')).toBe('http://localhost:5173');
    expect(buildMagicLinkUrl('https://monopoly.example/', 'abc+/=')).toBe(
      'https://monopoly.example/api/auth/magic-link/verify?token=abc%2B%2F%3D',
    );
    expect(buildMagicLinkUrl('http://localhost:5173', 'tok')).toBe(
      'http://localhost:5173/api/auth/magic-link/verify?token=tok',
    );
  });
});

describe('MatchSummary: sanificazione e ricostruzione', () => {
  it('sanitizeMatchSummary normalizza campi e valori', () => {
    const clean = sanitizeMatchSummary({
      id: '  m1  ',
      themeId: 'cc',
      finishedAt: 1234,
      players: [
        { playerId: ' p1 ', name: '  Alice  ', tokenId: 'ship', cash: 100.6, netWorth: 2400.2, winner: true },
        { playerId: '', name: 'ignorato' },
        'non-un-oggetto',
        { playerId: 'p2', name: '', tokenId: 'sconosciuto', cash: '300', netWorth: 'x', winner: 'yes' },
      ],
    });
    expect(clean).toEqual({
      id: 'm1',
      themeId: 'cc',
      finishedAt: 1234,
      players: [
        { playerId: 'p1', name: 'Alice', tokenId: 'ship', cash: 101, netWorth: 2400, winner: true },
        { playerId: 'p2', name: 'p2', tokenId: 'tophat', cash: 300, netWorth: 0, winner: false },
      ],
    });
  });

  it('sanitizeMatchSummary rifiuta riepiloghi senza campi minimi', () => {
    expect(sanitizeMatchSummary(null)).toBeNull();
    expect(sanitizeMatchSummary('x')).toBeNull();
    expect(sanitizeMatchSummary({ ...sampleSummary, id: '' })).toBeNull();
    expect(sanitizeMatchSummary({ ...sampleSummary, finishedAt: 'ieri' })).toBeNull();
    expect(sanitizeMatchSummary({ ...sampleSummary, finishedAt: Number.NaN })).toBeNull();
    expect(sanitizeMatchSummary({ ...sampleSummary, players: 'no' })).toBeNull();
    expect(sanitizeMatchSummary(sampleSummary)).toEqual(sampleSummary);
  });

  it('normalizza tema e token con fallback sicuri', () => {
    expect(normalizeThemeId('cc')).toBe('cc');
    expect(normalizeThemeId('classic')).toBe('classic');
    expect(normalizeThemeId('altro')).toBe('classic');
    expect(normalizeThemeId(3)).toBe('classic');
    expect(normalizeTokenId('wheelbarrow')).toBe('wheelbarrow');
    expect(normalizeTokenId('razzo')).toBe('tophat');
  });

  it('summaryFromPlayerRows ricostruisce dalle righe match_players', () => {
    const row: MatchRow = {
      id: 'match-1',
      theme_id: 'cc',
      finished_at: new Date(1_700_000_000_000),
      summary: null,
    };
    const players: MatchPlayerRow[] = [
      { match_id: 'match-1', player_id: 'p2', name: 'Bob', token: 'dog', cash: '0', net_worth: 900, winner: false },
      { match_id: 'match-1', player_id: 'p1', name: 'Alice', token: 'car', cash: 1200, net_worth: 3400, winner: true },
    ];
    expect(summaryFromPlayerRows(row, players)).toEqual({
      id: 'match-1',
      themeId: 'cc',
      finishedAt: 1_700_000_000_000,
      players: [
        { playerId: 'p2', name: 'Bob', tokenId: 'dog', cash: 0, netWorth: 900, winner: false },
        { playerId: 'p1', name: 'Alice', tokenId: 'car', cash: 1200, netWorth: 3400, winner: true },
      ],
    });
  });

  it('summaryFromPlayerRows usa il JSONB salvato se mancano le righe giocatore', () => {
    const row: MatchRow = {
      id: 'match-1',
      theme_id: 'classic',
      finished_at: '2023-11-14T22:13:20.000Z',
      summary: JSON.stringify(sampleSummary),
    };
    expect(summaryFromPlayerRows(row, [])).toEqual(sampleSummary);

    // riepilogo salvato come oggetto JSONB già parsato da pg
    expect(summaryFromPlayerRows({ ...row, summary: sampleSummary }, [])).toEqual(sampleSummary);

    // riepilogo illeggibile → riepilogo vuoto ma coerente
    expect(summaryFromPlayerRows({ ...row, summary: '{rotto' }, [])).toEqual({
      id: 'match-1',
      themeId: 'classic',
      finishedAt: Date.parse('2023-11-14T22:13:20.000Z'),
      players: [],
    });
  });

  it('computeWinRate restituisce una frazione 0..1', () => {
    expect(computeWinRate(0, 0)).toBe(0);
    expect(computeWinRate(0, 5)).toBe(0);
    expect(computeWinRate(1, 4)).toBe(0.25);
    expect(computeWinRate(3, 3)).toBe(1);
    expect(computeWinRate(5, 3)).toBe(1);
    expect(computeWinRate(-1, 3)).toBe(0);
    expect(computeWinRate(1, 0)).toBe(0);
  });
});

describe('toAccountInfo', () => {
  const base: AccountRow = {
    id: 'acc-1',
    email: 'mario@example.com',
    display_name: 'Mario',
    avatar_url: 'https://example.com/a.png',
    google_sub: null,
    provider: 'email',
    created_at: '2023-01-01T00:00:00.000Z',
  };

  it('espone solo i campi pubblici di AccountInfo', () => {
    const info = toAccountInfo(base);
    expect(info).toEqual({
      id: 'acc-1',
      email: 'mario@example.com',
      displayName: 'Mario',
      avatarUrl: 'https://example.com/a.png',
      provider: 'email',
    });
    expect(Object.keys(info).sort()).toEqual(['avatarUrl', 'displayName', 'email', 'id', 'provider']);
  });

  it('deduce provider google da google_sub o provider', () => {
    expect(toAccountInfo({ ...base, google_sub: 'sub-1', provider: 'email' }).provider).toBe('google');
    expect(toAccountInfo({ ...base, provider: 'google' }).provider).toBe('google');
    expect(toAccountInfo({ ...base, display_name: null, avatar_url: null })).toMatchObject({
      displayName: null,
      avatarUrl: null,
      provider: 'email',
    });
  });
});

describe('migrazione SQL 001_accounts.sql', () => {
  it('è presente nella cartella migrations e crea tutte le tabelle in modo idempotente', () => {
    const migrations = loadMigrations(DEFAULT_MIGRATIONS_DIR);
    const first = migrations.find((m) => m.name === '001_accounts.sql');
    expect(first, '001_accounts.sql mancante').toBeDefined();
    const sql = first!.sql.toLowerCase();
    for (const table of ['accounts', 'account_guests', 'auth_sessions', 'magic_links', 'matches', 'match_players']) {
      expect(sql).toContain(`create table if not exists ${table}`);
    }
    for (const column of ['email', 'google_sub', 'display_name', 'avatar_url', 'provider', 'expires_at', 'used_at', 'summary', 'account_id', 'net_worth', 'winner']) {
      expect(sql).toContain(column);
    }
    expect(sql).toContain('create index if not exists');
    expect(sql).toContain('references accounts(id)');
    expect(sql).toContain('primary key (match_id, player_id)');
    // niente comandi distruttivi
    expect(sql).not.toContain('drop table');
    expect(sql).not.toContain('truncate');
  });
});
