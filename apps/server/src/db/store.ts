import { randomUUID } from 'node:crypto';
import pg from 'pg';
import type { AccountStats, MatchPlayerSummary, MatchSummary } from '@monopoly/protocol';
import { describeError } from '../util.js';
import { loadMigrations, runMigrations, type MigrationFile } from './migrate.js';
import {
  computeWinRate,
  sanitizeMatchSummary,
  summaryFromPlayerRows,
  toMillis,
} from './pure.js';
import {
  AccountsDisabledError,
  AccountsUnavailableError,
  type AccountRow,
  type AccountStoreOptions,
  type AccountsExport,
  type AccountsRepository,
  type GoogleAccountInput,
  type GoogleProfileUpdate,
  type MatchPlayerRow,
  type MatchRow,
  type PoolFactory,
  type PoolLike,
  type Queryable,
} from './types.js';

const ACCOUNT_COLUMNS = 'id, email, display_name, avatar_url, google_sub, provider, created_at';

/** Crea un `pg.Pool` reale (usato solo se `DATABASE_URL` è configurato). */
export const createPgPool: PoolFactory = (databaseUrl: string): PoolLike => {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    application_name: 'monopoly-3d',
  });
  // Gli errori su client inattivi non devono mai diventare un'eccezione non gestita.
  pool.on('error', () => undefined);
  return pool as unknown as PoolLike;
};

function rowToAccount(row: Record<string, unknown> | undefined | null): AccountRow | null {
  if (!row) return null;
  if (typeof row.id !== 'string' || typeof row.email !== 'string') return null;
  return {
    id: row.id,
    email: row.email,
    display_name: typeof row.display_name === 'string' ? row.display_name : null,
    avatar_url: typeof row.avatar_url === 'string' ? row.avatar_url : null,
    google_sub: typeof row.google_sub === 'string' ? row.google_sub : null,
    provider: typeof row.provider === 'string' ? row.provider : 'email',
    created_at: (row.created_at as Date | string | null | undefined) ?? null,
  };
}

function toCount(value: unknown): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : 0;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/**
 * Accesso PostgreSQL per account e storico partite.
 *
 * - Il pool viene creato solo al primo uso e solo se `DATABASE_URL` è presente.
 * - Le migrazioni SQL idempotenti girano una volta sola all'inizializzazione (primo uso).
 * - Qualsiasi errore di connessione/query viene loggato come warning e trasformato in
 *   `AccountsUnavailableError` (le route rispondono 503 `accounts_unavailable`, mai crash).
 */
export class AccountStore implements AccountsRepository {
  private pool: PoolLike | null = null;
  private initPromise: Promise<void> | null = null;
  private ready = false;

  constructor(private readonly options: AccountStoreOptions) {}

  get enabled(): boolean {
    return typeof this.options.databaseUrl === 'string' && this.options.databaseUrl.trim() !== '';
  }

  /** Crea il pool (se serve), esegue le migrazioni e attende che il DB sia pronto. */
  async ensureReady(): Promise<void> {
    if (!this.enabled) throw new AccountsDisabledError();
    if (this.ready && this.pool) return;
    if (!this.initPromise) {
      this.initPromise = this.init().catch((err: unknown) => {
        this.initPromise = null;
        const error = err instanceof AccountsUnavailableError ? err : new AccountsUnavailableError(err);
        this.options.log.warn({ err: describeError(err) }, 'PostgreSQL per account non raggiungibile');
        throw error;
      });
    }
    await this.initPromise;
  }

  private async init(): Promise<void> {
    const pool = this.getPool();
    const migrations: MigrationFile[] = this.options.migrations
      ? this.options.migrations.map((sql, index) => ({ name: `inline_${String(index + 1).padStart(3, '0')}.sql`, sql }))
      : loadMigrations(this.options.migrationsDir);
    await runMigrations(pool, { migrations });
    this.ready = true;
    this.options.log.info?.('Database account pronto (migrazioni applicate)');
  }

  private getPool(): PoolLike {
    if (this.pool) return this.pool;
    const url = this.options.databaseUrl?.trim();
    if (!url) throw new AccountsDisabledError();
    const factory = this.options.poolFactory ?? createPgPool;
    let pool: PoolLike;
    try {
      pool = factory(url);
    } catch (err) {
      throw new AccountsUnavailableError(err);
    }
    pool.on?.('error', (err: Error) => {
      this.options.log.warn({ err: describeError(err) }, 'Errore su connessione PostgreSQL inattiva');
    });
    this.pool = pool;
    return pool;
  }

  /** Esegue `fn` su un DB pronto; ogni errore di query diventa `AccountsUnavailableError`. */
  private async run<T>(fn: (db: Queryable) => Promise<T>): Promise<T> {
    await this.ensureReady();
    const db = this.pool;
    if (!db) throw new AccountsUnavailableError();
    try {
      return await fn(db);
    } catch (err) {
      if (err instanceof AccountsDisabledError || err instanceof AccountsUnavailableError) throw err;
      this.options.log.warn({ err: describeError(err) }, 'Query PostgreSQL account fallita');
      throw new AccountsUnavailableError(err);
    }
  }

  /** Chiude il pool (hook `onClose` di Fastify). */
  async close(): Promise<void> {
    const pool = this.pool;
    this.pool = null;
    this.ready = false;
    this.initPromise = null;
    if (!pool) return;
    try {
      await pool.end();
    } catch (err) {
      this.options.log.warn({ err: describeError(err) }, 'Chiusura pool PostgreSQL fallita');
    }
  }

  /* ------------------------------ sessioni ------------------------------ */

  async findAccountBySession(tokenHash: string, nowMs: number): Promise<AccountRow | null> {
    return this.run(async (db) => {
      const res = await db.query<Record<string, unknown>>(
        `SELECT a.id, a.email, a.display_name, a.avatar_url, a.google_sub, a.provider, a.created_at
         FROM auth_sessions s
         JOIN accounts a ON a.id = s.account_id
         WHERE s.token_hash = $1 AND s.expires_at > $2
         LIMIT 1`,
        [tokenHash, new Date(nowMs)],
      );
      return rowToAccount(res.rows[0]);
    });
  }

  async createAuthSession(tokenHash: string, accountId: string, expiresAt: Date): Promise<void> {
    await this.run(async (db) => {
      await db.query(
        `INSERT INTO auth_sessions (token_hash, account_id, expires_at) VALUES ($1, $2, $3)`,
        [tokenHash, accountId, expiresAt],
      );
    });
  }

  async deleteAuthSession(tokenHash: string): Promise<void> {
    await this.run(async (db) => {
      await db.query(`DELETE FROM auth_sessions WHERE token_hash = $1`, [tokenHash]);
    });
  }

  /* ------------------------------ magic link ---------------------------- */

  async insertMagicLink(tokenHash: string, email: string, expiresAt: Date): Promise<void> {
    await this.run(async (db) => {
      await db.query(
        `INSERT INTO magic_links (token_hash, email, expires_at) VALUES ($1, $2, $3)`,
        [tokenHash, email, expiresAt],
      );
    });
  }

  /** Consumo atomico: una sola richiesta può passare da used_at NULL a valorizzato. */
  async consumeMagicLink(tokenHash: string, nowMs: number): Promise<string | null> {
    return this.run(async (db) => {
      const res = await db.query<{ email?: unknown }>(
        `UPDATE magic_links
         SET used_at = $2
         WHERE token_hash = $1 AND used_at IS NULL AND expires_at > $2
         RETURNING email`,
        [tokenHash, new Date(nowMs)],
      );
      const email = res.rows[0]?.email;
      return typeof email === 'string' ? email : null;
    });
  }

  /* -------------------------------- account ----------------------------- */

  /** Trova l'account per email oppure lo crea (upsert atomico su email unica). */
  async findOrCreateAccountByEmail(email: string): Promise<AccountRow> {
    return this.run(async (db) => {
      const res = await db.query<Record<string, unknown>>(
        `INSERT INTO accounts (id, email, provider)
         VALUES ($1, $2, 'email')
         ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email
         RETURNING ${ACCOUNT_COLUMNS}`,
        [randomUUID(), email],
      );
      const account = rowToAccount(res.rows[0]);
      if (!account) throw new Error('findOrCreateAccountByEmail: nessuna riga restituita');
      return account;
    });
  }

  async findAccountByGoogleSub(sub: string): Promise<AccountRow | null> {
    return this.run(async (db) => {
      const res = await db.query<Record<string, unknown>>(
        `SELECT ${ACCOUNT_COLUMNS} FROM accounts WHERE google_sub = $1 LIMIT 1`,
        [sub],
      );
      return rowToAccount(res.rows[0]);
    });
  }

  /**
   * Crea un account Google o collega google_sub a un account esistente con la stessa email.
   * Il chiamante ha già verificato che `google_sub` non sia già associato.
   */
  async upsertGoogleAccount(input: GoogleAccountInput): Promise<AccountRow> {
    return this.run(async (db) => {
      const res = await db.query<Record<string, unknown>>(
        `INSERT INTO accounts (id, email, display_name, avatar_url, google_sub, provider)
         VALUES ($1, $2, $3, $4, $5, 'google')
         ON CONFLICT (email) DO UPDATE SET
           google_sub = COALESCE(accounts.google_sub, EXCLUDED.google_sub),
           display_name = COALESCE(EXCLUDED.display_name, accounts.display_name),
           avatar_url = COALESCE(EXCLUDED.avatar_url, accounts.avatar_url),
           provider = 'google'
         RETURNING ${ACCOUNT_COLUMNS}`,
        [input.id, input.email, input.displayName, input.avatarUrl, input.googleSub],
      );
      const account = rowToAccount(res.rows[0]);
      if (!account) throw new Error('upsertGoogleAccount: nessuna riga restituita');
      return account;
    });
  }

  async updateGoogleProfile(accountId: string, profile: GoogleProfileUpdate): Promise<AccountRow | null> {
    return this.run(async (db) => {
      const res = await db.query<Record<string, unknown>>(
        `UPDATE accounts
         SET display_name = COALESCE($2, display_name),
             avatar_url = COALESCE($3, avatar_url),
             provider = 'google'
         WHERE id = $1
         RETURNING ${ACCOUNT_COLUMNS}`,
        [accountId, profile.displayName, profile.avatarUrl],
      );
      return rowToAccount(res.rows[0]);
    });
  }

  /** Collega la sessione ospite (uid) all'account; se già collegata aggiorna il collegamento. */
  async linkGuest(uid: string, accountId: string): Promise<void> {
    await this.run(async (db) => {
      await db.query(
        `INSERT INTO account_guests (uid, account_id) VALUES ($1, $2)
         ON CONFLICT (uid) DO UPDATE SET account_id = EXCLUDED.account_id, linked_at = now()`,
        [uid, accountId],
      );
    });
  }

  /** Account e sessioni ancora valide, in sola lettura. */
  async exportAccounts(nowMs: number): Promise<AccountsExport> {
    return this.run(async (db) => {
      const accounts = await db.query<Record<string, unknown>>(`SELECT ${ACCOUNT_COLUMNS} FROM accounts ORDER BY created_at`);
      const sessions = await db.query<{ token_hash: string; account_id: string; expires_at: Date }>(
        `SELECT token_hash, account_id, expires_at FROM auth_sessions WHERE expires_at > $1`,
        [new Date(nowMs)],
      );
      return {
        accounts: accounts.rows.map((row) => {
          const account = rowToAccount(row);
          // Meglio nessuna copia che una copia con un account in meno.
          if (!account) throw new Error('exportAccounts: riga account non valida');
          return {
            id: account.id,
            email: account.email,
            displayName: account.display_name,
            avatarUrl: account.avatar_url,
            googleSub: account.google_sub,
            provider: account.provider,
            createdAt: toMillis(account.created_at),
          };
        }),
        sessions: sessions.rows.map((row) => ({
          tokenHash: row.token_hash,
          accountId: row.account_id,
          expiresAt: toMillis(row.expires_at),
        })),
      };
    });
  }

  /* --------------------------- storico partite -------------------------- */

  /**
   * Salva la partita una sola volta (ON CONFLICT DO NOTHING su matches.id) e associa
   * ogni giocatore all'account trovato tramite account_guests.uid = playerId.
   * Restituisce true se la partita è stata inserita, false se già presente o non valida.
   */
  async recordMatch(summary: MatchSummary): Promise<boolean> {
    if (!this.enabled) throw new AccountsDisabledError();
    const clean = sanitizeMatchSummary(summary);
    if (!clean) return false;
    return this.run(async (db) => {
      const inserted = await db.query<{ id?: unknown }>(
        `INSERT INTO matches (id, theme_id, finished_at, summary)
         VALUES ($1, $2, $3, $4::jsonb)
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [clean.id, clean.themeId, new Date(clean.finishedAt), JSON.stringify(clean)],
      );
      if (inserted.rows.length === 0) return false;

      for (const player of clean.players) {
        await db.query(
          `INSERT INTO match_players (match_id, player_id, account_id, name, token, cash, net_worth, winner)
           VALUES ($1, $2, (SELECT account_id FROM account_guests WHERE uid = $2), $3, $4, $5, $6, $7)
           ON CONFLICT (match_id, player_id) DO NOTHING`,
          [
            clean.id,
            player.playerId,
            player.name,
            player.tokenId,
            player.cash,
            player.netWorth,
            player.winner,
          ],
        );
      }
      return true;
    });
  }

  /**
   * Statistiche dell'account: partite, vittorie, win rate e ultime 10 partite.
   * Conta anche le partite giocate come ospite con uid poi collegati all'account
   * (lo storico ospite segue il collegamento in account_guests).
   */
  async getAccountStats(accountId: string): Promise<AccountStats> {
    return this.run(async (db) => {
      const totals = await db.query<{ matches?: unknown; wins?: unknown }>(
        `SELECT COUNT(DISTINCT mp.match_id) AS matches,
                COUNT(*) FILTER (WHERE mp.winner) AS wins
         FROM match_players mp
         WHERE mp.account_id = $1
            OR mp.player_id IN (SELECT g.uid FROM account_guests g WHERE g.account_id = $1)`,
        [accountId],
      );
      const matches = toCount(totals.rows[0]?.matches);
      const wins = Math.min(matches, toCount(totals.rows[0]?.wins));

      const recent = await db.query<MatchRow>(
        `SELECT m.id, m.theme_id, m.finished_at, m.summary
         FROM matches m
         WHERE EXISTS (
           SELECT 1 FROM match_players mp
           WHERE mp.match_id = m.id
             AND (mp.account_id = $1
                  OR mp.player_id IN (SELECT g.uid FROM account_guests g WHERE g.account_id = $1))
         )
         ORDER BY m.finished_at DESC
         LIMIT 10`,
        [accountId],
      );

      const matchIds = recent.rows
        .map((row) => row.id)
        .filter((id): id is string => typeof id === 'string' && id !== '');
      const playersByMatch = new Map<string, MatchPlayerRow[]>();
      if (matchIds.length > 0) {
        const players = await db.query<MatchPlayerRow>(
          `SELECT match_id, player_id, name, token, cash, net_worth, winner
           FROM match_players
           WHERE match_id = ANY($1::text[])`,
          [matchIds],
        );
        for (const player of players.rows) {
          if (typeof player.match_id !== 'string') continue;
          const list = playersByMatch.get(player.match_id) ?? [];
          list.push(player);
          playersByMatch.set(player.match_id, list);
        }
      }

      const recentMatches: MatchSummary[] = [];
      for (const row of recent.rows) {
        const summary = summaryFromPlayerRows(row, playersByMatch.get(String(row.id)) ?? []);
        if (summary) recentMatches.push(summary);
      }

      return {
        matches,
        wins,
        winRate: computeWinRate(wins, matches),
        recentMatches: recentMatches.slice(0, 10),
      };
    });
  }
}

/** Crea uno `AccountStore` a partire dalle opzioni (factory comoda per i test). */
export function createAccountStore(options: AccountStoreOptions): AccountStore {
  return new AccountStore(options);
}

/** Tipo pubblico della lista giocatori (ri-esportato per comodità dei consumer). */
export type StoredMatchPlayer = MatchPlayerSummary;
