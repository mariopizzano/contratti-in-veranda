import { describe, expect, it, vi } from 'vitest';
import type { MatchSummary } from '@monopoly/protocol';
import { AccountStore } from './store.js';
import { loadMigrations } from './migrate.js';
import {
  AccountsDisabledError,
  AccountsUnavailableError,
  type AccountStoreOptions,
  type PoolFactory,
  type StoreLogger,
} from './types.js';
import { ScriptedPool, type QueryResponder } from '../auth/testDoubles.js';

const DATABASE_URL = 'postgres://monopoly:secret@db.example:5432/monopoly';

interface LogSpy {
  log: StoreLogger;
  warns: Array<{ obj: unknown; msg?: string }>;
  infos: Array<{ obj: unknown; msg?: string }>;
}

function makeLog(): LogSpy {
  const warns: Array<{ obj: unknown; msg?: string }> = [];
  const infos: Array<{ obj: unknown; msg?: string }> = [];
  return {
    warns,
    infos,
    log: {
      warn: (obj, msg) => {
        warns.push({ obj, msg });
      },
      info: (obj, msg) => {
        infos.push({ obj, msg });
      },
      debug: () => undefined,
      error: () => undefined,
    },
  };
}

const summary: MatchSummary = {
  id: 'match-1',
  themeId: 'classic',
  finishedAt: 1_700_000_000_000,
  players: [
    { playerId: 'uid-winner', name: 'Alice', tokenId: 'car', cash: 1200, netWorth: 3400, winner: true },
    { playerId: 'uid-guest', name: 'Bob', tokenId: 'dog', cash: 0, netWorth: 900, winner: false },
  ],
};

function makeStore(
  pool: ScriptedPool,
  overrides: Partial<AccountStoreOptions> = {},
): { store: AccountStore; log: LogSpy; factory: ReturnType<typeof vi.fn<PoolFactory>> } {
  const log = makeLog();
  const factory = vi.fn<PoolFactory>(() => pool);
  const store = new AccountStore({ databaseUrl: DATABASE_URL, log: log.log, poolFactory: factory, ...overrides });
  return { store, log, factory };
}

describe('AccountStore senza DATABASE_URL', () => {
  it('è disabilitato, non crea il pool e lancia AccountsDisabledError', async () => {
    const log = makeLog();
    const factory = vi.fn<PoolFactory>();
    const store = new AccountStore({ databaseUrl: undefined, log: log.log, poolFactory: factory });
    expect(store.enabled).toBe(false);
    await expect(store.ensureReady()).rejects.toBeInstanceOf(AccountsDisabledError);
    await expect(store.findAccountBySession('h', Date.now())).rejects.toBeInstanceOf(AccountsDisabledError);
    await expect(store.recordMatch(summary)).rejects.toBeInstanceOf(AccountsDisabledError);
    await expect(store.getAccountStats('acc')).rejects.toBeInstanceOf(AccountsDisabledError);
    expect(factory).not.toHaveBeenCalled();
    await store.close();
  });

  it('tratta una DATABASE_URL vuota come assente', () => {
    const store = new AccountStore({ databaseUrl: '   ', log: makeLog().log });
    expect(store.enabled).toBe(false);
  });
});

describe('AccountStore: pool pigro e migrazioni', () => {
  it('crea il pool solo al primo uso ed esegue le migrazioni una sola volta', async () => {
    const pool = new ScriptedPool((text) => {
      if (text.includes('INSERT INTO accounts')) {
        return {
          rows: [
            {
              id: 'acc-1',
              email: 'mario@example.com',
              display_name: null,
              avatar_url: null,
              google_sub: null,
              provider: 'email',
              created_at: new Date(),
            },
          ],
        };
      }
      return { rows: [] };
    });
    const { store, log, factory } = makeStore(pool);
    const migrationCount = loadMigrations().length;

    expect(factory).not.toHaveBeenCalled();
    expect(pool.calls).toHaveLength(0);

    const account = await store.findOrCreateAccountByEmail('mario@example.com');
    expect(account.id).toBe('acc-1');
    expect(factory).toHaveBeenCalledTimes(1);
    expect(factory).toHaveBeenCalledWith(DATABASE_URL);
    expect(pool.connectCalls).toBe(migrationCount);
    expect(pool.callsMatching('BEGIN')).toHaveLength(migrationCount);
    expect(pool.callsMatching('COMMIT')).toHaveLength(migrationCount);
    // la migrazione 001_accounts.sql è stata eseguita
    expect(pool.calls.some((call) => call.text.includes('CREATE TABLE IF NOT EXISTS accounts'))).toBe(true);

    // secondo uso: niente nuove migrazioni né nuovo pool
    await store.findOrCreateAccountByEmail('lucia@example.com');
    expect(factory).toHaveBeenCalledTimes(1);
    expect(pool.connectCalls).toBe(migrationCount);
    expect(pool.callsMatching('BEGIN')).toHaveLength(migrationCount);
    expect(pool.callsMatching('INSERT INTO accounts')).toHaveLength(2);
    expect(log.warns).toHaveLength(0);
    expect(log.infos.length).toBe(1);

    await store.close();
    expect(pool.endCalls).toBe(1);
    await store.close();
    expect(pool.endCalls).toBe(1);
  });

  it('con DB non raggiungibile logga un warning, risponde AccountsUnavailableError e riprova al prossimo uso', async () => {
    const pool = new ScriptedPool((text) => {
      if (text.includes('CREATE TABLE')) throw new Error('ECONNREFUSED');
      return { rows: [] };
    });
    const { store, log, factory } = makeStore(pool);

    await expect(store.ensureReady()).rejects.toBeInstanceOf(AccountsUnavailableError);
    expect(log.warns.length).toBeGreaterThanOrEqual(1);
    expect(log.warns[0]!.msg).toContain('PostgreSQL');
    expect(pool.callsMatching('ROLLBACK')).toHaveLength(1);
    await expect(store.getAccountStats('acc')).rejects.toBeInstanceOf(AccountsUnavailableError);
    // il pool viene riusato (non ricreato) ma la migrazione viene ritentata
    expect(factory).toHaveBeenCalledTimes(1);
    expect(pool.callsMatching('BEGIN').length).toBeGreaterThanOrEqual(2);

    // il DB torna disponibile: il tentativo successivo riesce
    pool.setResponder((text) => {
      if (text.includes('COUNT(DISTINCT')) return { rows: [{ matches: '0', wins: '0' }] };
      return { rows: [] };
    });
    const stats = await store.getAccountStats('acc');
    expect(stats).toEqual({ matches: 0, wins: 0, winRate: 0, recentMatches: [] });
  });

  it('se la creazione del pool fallisce logga e lancia AccountsUnavailableError', async () => {
    const log = makeLog();
    let attempts = 0;
    const pool = new ScriptedPool((text) => {
      if (text.includes('COUNT(DISTINCT')) return { rows: [{ matches: '0', wins: '0' }] };
      return { rows: [] };
    });
    const factory: PoolFactory = () => {
      attempts += 1;
      if (attempts === 1) throw new Error('configurazione pool non valida');
      return pool;
    };
    const store = new AccountStore({ databaseUrl: DATABASE_URL, log: log.log, poolFactory: factory });
    await expect(store.ensureReady()).rejects.toBeInstanceOf(AccountsUnavailableError);
    expect(log.warns).toHaveLength(1);
    await store.ensureReady();
    expect(attempts).toBe(2);
    expect(store.enabled).toBe(true);
  });

  it('un errore di query dopo l’avvio diventa AccountsUnavailableError con warning', async () => {
    const pool = new ScriptedPool(() => ({ rows: [] }));
    const { store, log } = makeStore(pool);
    await store.ensureReady();
    pool.setResponder((text) => {
      if (text.includes('INSERT INTO auth_sessions')) throw new Error('connessione persa');
      return { rows: [] };
    });
    await expect(store.createAuthSession('hash', 'acc', new Date())).rejects.toBeInstanceOf(
      AccountsUnavailableError,
    );
    expect(log.warns.some((w) => w.msg?.includes('Query PostgreSQL account fallita'))).toBe(true);
  });

  it('gli errori del pool inattivo vengono loggati senza lanciare', async () => {
    const pool = new ScriptedPool();
    const { store, log } = makeStore(pool);
    await store.ensureReady();
    expect(pool.onErrorListener).toBeTypeOf('function');
    expect(() => pool.onErrorListener?.(new Error('idle client'))).not.toThrow();
    expect(log.warns.some((w) => w.msg?.includes('inattiva'))).toBe(true);
  });
});

describe('AccountStore: magic link e sessioni', () => {
  it('insertMagicLink salva hash, email e scadenza; consumeMagicLink è atomico via UPDATE ... RETURNING', async () => {
    let used = false;
    const pool = new ScriptedPool((text) => {
      if (text.includes('UPDATE magic_links')) {
        if (used) return { rows: [] };
        used = true;
        return { rows: [{ email: 'mario@example.com' }] };
      }
      return { rows: [] };
    });
    const { store } = makeStore(pool);
    const expiresAt = new Date(1_700_000_900_000);
    await store.insertMagicLink('hash-1', 'mario@example.com', expiresAt);
    const insert = pool.callsMatching('INSERT INTO magic_links')[0]!;
    expect(insert.params).toEqual(['hash-1', 'mario@example.com', expiresAt]);

    const email = await store.consumeMagicLink('hash-1', 1_700_000_100_000);
    expect(email).toBe('mario@example.com');
    const update = pool.callsMatching('UPDATE magic_links')[0]!;
    expect(update.text).toContain('used_at IS NULL');
    expect(update.text).toContain('expires_at > $2');
    expect(update.text).toContain('RETURNING email');
    expect(update.params).toEqual(['hash-1', new Date(1_700_000_100_000)]);

    // secondo consumo: nessuna riga → null
    expect(await store.consumeMagicLink('hash-1', 1_700_000_200_000)).toBeNull();
  });

  it('findAccountBySession cerca solo sessioni non scadute', async () => {
    const pool = new ScriptedPool((text) => {
      if (text.includes('FROM auth_sessions s')) {
        return {
          rows: [
            {
              id: 'acc-1',
              email: 'mario@example.com',
              display_name: 'Mario',
              avatar_url: null,
              google_sub: 'sub-1',
              provider: 'google',
            },
          ],
        };
      }
      return { rows: [] };
    });
    const { store } = makeStore(pool);
    const account = await store.findAccountBySession('hash-x', 1_700_000_000_000);
    expect(account).toMatchObject({ id: 'acc-1', email: 'mario@example.com', display_name: 'Mario', google_sub: 'sub-1' });
    const call = pool.callsMatching('FROM auth_sessions s')[0]!;
    expect(call.text).toContain('s.expires_at > $2');
    expect(call.params).toEqual(['hash-x', new Date(1_700_000_000_000)]);
  });

  it('deleteAuthSession e linkGuest usano query parametrizzate', async () => {
    const pool = new ScriptedPool();
    const { store } = makeStore(pool);
    await store.deleteAuthSession('hash-1');
    expect(pool.callsMatching('DELETE FROM auth_sessions')[0]!.params).toEqual(['hash-1']);
    await store.linkGuest('uid-1', 'acc-1');
    const link = pool.callsMatching('INSERT INTO account_guests')[0]!;
    expect(link.params).toEqual(['uid-1', 'acc-1']);
    expect(link.text).toContain('ON CONFLICT (uid) DO UPDATE');
  });
});

describe('AccountStore: salvataggio partite', () => {
  it('recordMatch salva la partita una sola volta e associa i giocatori via account_guests', async () => {
    const insertedIds = new Set<string>();
    const pool = new ScriptedPool((text, params) => {
      if (text.includes('INSERT INTO matches')) {
        const id = String(params[0]);
        if (insertedIds.has(id)) return { rows: [] };
        insertedIds.add(id);
        return { rows: [{ id }] };
      }
      return { rows: [] };
    });
    const { store } = makeStore(pool);

    expect(await store.recordMatch(summary)).toBe(true);
    const matchInsert = pool.callsMatching('INSERT INTO matches')[0]!;
    expect(matchInsert.text).toContain('ON CONFLICT (id) DO NOTHING');
    expect(matchInsert.params[0]).toBe('match-1');
    expect(matchInsert.params[1]).toBe('classic');
    expect(matchInsert.params[2]).toEqual(new Date(summary.finishedAt));
    expect(JSON.parse(String(matchInsert.params[3]))).toEqual(summary);

    const playerInserts = pool.callsMatching('INSERT INTO match_players');
    expect(playerInserts).toHaveLength(2);
    expect(playerInserts[0]!.text).toContain('(SELECT account_id FROM account_guests WHERE uid = $2)');
    expect(playerInserts[0]!.text).toContain('ON CONFLICT (match_id, player_id) DO NOTHING');
    expect(playerInserts[0]!.params).toEqual(['match-1', 'uid-winner', 'Alice', 'car', 1200, 3400, true]);
    expect(playerInserts[1]!.params).toEqual(['match-1', 'uid-guest', 'Bob', 'dog', 0, 900, false]);

    // stesso id → ON CONFLICT DO NOTHING non restituisce righe: nessun reinserimento giocatori
    expect(await store.recordMatch(summary)).toBe(false);
    expect(pool.callsMatching('INSERT INTO matches')).toHaveLength(2);
    expect(pool.callsMatching('INSERT INTO match_players')).toHaveLength(2);
  });

  it('recordMatch ignora riepiloghi non validi senza toccare il DB', async () => {
    const pool = new ScriptedPool();
    const { store } = makeStore(pool);
    await store.ensureReady();
    const callsBefore = pool.calls.length;
    expect(await store.recordMatch({ ...summary, id: '' })).toBe(false);
    expect(await store.recordMatch(null as unknown as MatchSummary)).toBe(false);
    expect(pool.calls.length).toBe(callsBefore);
  });
});

describe('AccountStore: statistiche', () => {
  it('calcola partite, vittorie, win rate e ricostruisce le ultime 10 partite', async () => {
    const storedOlder: MatchSummary = {
      id: 'm-1',
      themeId: 'classic',
      finishedAt: 1_700_000_000_000,
      players: [{ playerId: 'uid-1', name: 'Mario', tokenId: 'car', cash: 10, netWorth: 500, winner: false }],
    };
    const responder: QueryResponder = (text) => {
      if (text.includes('COUNT(DISTINCT mp.match_id)')) {
        return { rows: [{ matches: '3', wins: '2' }] };
      }
      if (text.includes('FROM matches m')) {
        return {
          rows: [
            { id: 'm-3', theme_id: 'cc', finished_at: new Date(1_700_000_200_000), summary: null },
            { id: 'm-1', theme_id: 'classic', finished_at: new Date(1_700_000_000_000), summary: JSON.stringify(storedOlder) },
          ],
        };
      }
      if (text.includes('WHERE match_id = ANY($1::text[])')) {
        // m-3 ha righe giocatore; m-1 no → fallback su summary JSONB
        return {
          rows: [
            { match_id: 'm-3', player_id: 'uid-1', name: 'Mario', token: 'ship', cash: 2500, net_worth: 4100, winner: true },
            { match_id: 'm-3', player_id: 'uid-2', name: 'Luigi', token: 'dog', cash: 0, net_worth: 1200, winner: false },
          ],
        };
      }
      return { rows: [] };
    };
    const pool = new ScriptedPool(responder);
    const { store } = makeStore(pool);

    const stats = await store.getAccountStats('acc-1');
    expect(stats.matches).toBe(3);
    expect(stats.wins).toBe(2);
    expect(stats.winRate).toBeCloseTo(2 / 3, 10);
    expect(stats.recentMatches).toEqual([
      {
        id: 'm-3',
        themeId: 'cc',
        finishedAt: 1_700_000_200_000,
        players: [
          { playerId: 'uid-1', name: 'Mario', tokenId: 'ship', cash: 2500, netWorth: 4100, winner: true },
          { playerId: 'uid-2', name: 'Luigi', tokenId: 'dog', cash: 0, netWorth: 1200, winner: false },
        ],
      },
      storedOlder,
    ]);

    const totals = pool.callsMatching('COUNT(DISTINCT mp.match_id)')[0]!;
    expect(totals.params).toEqual(['acc-1']);
    expect(totals.text).toContain('account_guests');
    const recent = pool.callsMatching('FROM matches m')[0]!;
    expect(recent.text).toContain('ORDER BY m.finished_at DESC');
    expect(recent.text).toContain('LIMIT 10');
    expect(recent.params).toEqual(['acc-1']);
    expect(pool.callsMatching('ANY($1::text[])')[0]!.params).toEqual([['m-3', 'm-1']]);
  });

  it('senza partite restituisce zeri e non interroga match_players', async () => {
    const pool = new ScriptedPool((text) => {
      if (text.includes('COUNT(DISTINCT mp.match_id)')) return { rows: [{ matches: '0', wins: '0' }] };
      return { rows: [] };
    });
    const { store } = makeStore(pool);
    const stats = await store.getAccountStats('acc-vuoto');
    expect(stats).toEqual({ matches: 0, wins: 0, winRate: 0, recentMatches: [] });
    expect(pool.callsMatching('ANY($1::text[])')).toHaveLength(0);
  });

  it('vittorie mai superiori alle partite (dati anomali)', async () => {
    const pool = new ScriptedPool((text) => {
      if (text.includes('COUNT(DISTINCT mp.match_id)')) return { rows: [{ matches: 1, wins: 4 }] };
      return { rows: [] };
    });
    const { store } = makeStore(pool);
    const stats = await store.getAccountStats('acc');
    expect(stats).toMatchObject({ matches: 1, wins: 1, winRate: 1 });
  });
});
