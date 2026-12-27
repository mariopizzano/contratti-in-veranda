import type { AccountStats, MatchSummary } from '@monopoly/protocol';

/* -------------------------------------------------------------------------- */
/*                          Astrazione database (pg)                          */
/* -------------------------------------------------------------------------- */

export interface QueryResultLike<R = Record<string, unknown>> {
  rows: R[];
  rowCount?: number | null;
}

/** Qualunque cosa sappia eseguire una query parametrizzata (Pool o Client pg). */
export interface Queryable {
  query<R = Record<string, unknown>>(text: string, params?: unknown[]): Promise<QueryResultLike<R>>;
}

export interface PoolClientLike extends Queryable {
  release(err?: Error | boolean): void;
}

export interface PoolLike extends Queryable {
  connect?(): Promise<PoolClientLike>;
  end(): Promise<void>;
  on?(event: 'error', listener: (err: Error) => void): unknown;
}

export type PoolFactory = (databaseUrl: string) => PoolLike;

/** Logger minimo atteso (compatibile con pino/FastifyBaseLogger e console). */
export interface StoreLogger {
  debug?(obj: unknown, msg?: string): void;
  info?(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
  error?(obj: unknown, msg?: string): void;
}

/* -------------------------------------------------------------------------- */
/*                               Errori account                               */
/* -------------------------------------------------------------------------- */

export const ACCOUNTS_DISABLED_MESSAGE =
  'Account e storico partite non disponibili: DATABASE_URL non configurato. Puoi comunque giocare in modalità ospite.';
export const ACCOUNTS_UNAVAILABLE_MESSAGE =
  'Servizio account temporaneamente non disponibile. Riprova tra poco.';

export class AccountsDisabledError extends Error {
  readonly code = 'accounts_disabled' as const;
  constructor(message: string = ACCOUNTS_DISABLED_MESSAGE) {
    super(message);
    this.name = 'AccountsDisabledError';
  }
}

export class AccountsUnavailableError extends Error {
  readonly code = 'accounts_unavailable' as const;
  constructor(cause?: unknown) {
    super(ACCOUNTS_UNAVAILABLE_MESSAGE);
    this.name = 'AccountsUnavailableError';
    if (cause !== undefined) this.cause = cause;
  }
}

/* -------------------------------------------------------------------------- */
/*                               Righe database                               */
/* -------------------------------------------------------------------------- */

export interface AccountRow {
  id: string;
  email: string;
  display_name: string | null;
  avatar_url: string | null;
  google_sub: string | null;
  provider: string;
  created_at?: Date | string | null;
}

export interface MatchRow {
  id: string;
  theme_id: string;
  finished_at: Date | string | number;
  summary: unknown;
}

export interface MatchPlayerRow {
  match_id: string;
  player_id: string;
  name: string;
  token: string | null;
  cash: number | string;
  net_worth: number | string;
  winner: boolean;
}

/* -------------------------------------------------------------------------- */
/*                           Repository (store/DB)                            */
/* -------------------------------------------------------------------------- */

export interface GoogleAccountInput {
  id: string;
  email: string;
  displayName: string | null;
  avatarUrl: string | null;
  googleSub: string;
}

export interface GoogleProfileUpdate {
  displayName: string | null;
  avatarUrl: string | null;
}

/** Copia degli account per il portale; date in millisecondi, token solo come hash. */
export interface AccountsExport {
  accounts: {
    id: string;
    email: string;
    displayName: string | null;
    avatarUrl: string | null;
    googleSub: string | null;
    provider: string;
    createdAt: number;
  }[];
  sessions: { tokenHash: string; accountId: string; expiresAt: number }[];
}

/**
 * Operazioni persistenti usate dal servizio account.
 * Implementata da `AccountStore` (PostgreSQL) e, nei test, da un fake in memoria.
 */
export interface AccountsRepository {
  readonly enabled: boolean;
  ensureReady?(): Promise<void>;
  close?(): Promise<void>;
  findAccountBySession(tokenHash: string, nowMs: number): Promise<AccountRow | null>;
  createAuthSession(tokenHash: string, accountId: string, expiresAt: Date): Promise<void>;
  deleteAuthSession(tokenHash: string): Promise<void>;
  insertMagicLink(tokenHash: string, email: string, expiresAt: Date): Promise<void>;
  consumeMagicLink(tokenHash: string, nowMs: number): Promise<string | null>;
  findOrCreateAccountByEmail(email: string): Promise<AccountRow>;
  findAccountByGoogleSub(sub: string): Promise<AccountRow | null>;
  upsertGoogleAccount(input: GoogleAccountInput): Promise<AccountRow>;
  updateGoogleProfile(accountId: string, profile: GoogleProfileUpdate): Promise<AccountRow | null>;
  linkGuest(uid: string, accountId: string): Promise<void>;
  exportAccounts(nowMs: number): Promise<AccountsExport>;
  recordMatch(summary: MatchSummary): Promise<boolean>;
  getAccountStats(accountId: string): Promise<AccountStats>;
}

export interface AccountStoreOptions {
  databaseUrl: string | undefined;
  log: StoreLogger;
  now?: () => number;
  /** Iniettabile nei test per evitare un PostgreSQL reale. */
  poolFactory?: PoolFactory;
  migrationsDir?: string;
  /** SQL di migrazione espliciti (in alternativa alla cartella). */
  migrations?: string[];
}
