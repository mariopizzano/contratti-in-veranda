import { randomUUID } from 'node:crypto';
import type { AccountStats, MatchPlayerSummary, MatchSummary } from '@monopoly/protocol';
import {
  computeWinRate,
  sanitizeMatchSummary,
  toMillis,
} from '../db/pure.js';
import {
  AccountsUnavailableError,
  type AccountRow,
  type AccountsExport,
  type AccountsRepository,
  type GoogleAccountInput,
  type GoogleProfileUpdate,
  type PoolClientLike,
  type PoolLike,
  type QueryResultLike,
} from '../db/types.js';

/* -------------------------------------------------------------------------- */
/*                    Repository in memoria (test service/HTTP)               */
/* -------------------------------------------------------------------------- */

interface StoredSession {
  accountId: string;
  expiresAt: number;
}

interface StoredMagicLink {
  email: string;
  expiresAt: number;
  usedAt: number | null;
}

interface StoredMatchPlayer {
  playerId: string;
  accountId: string | null;
  name: string;
  tokenId: string;
  cash: number;
  netWorth: number;
  winner: boolean;
}

interface StoredMatch {
  id: string;
  themeId: string;
  finishedAt: number;
  summary: MatchSummary;
  players: StoredMatchPlayer[];
}

/**
 * Implementazione in memoria di `AccountsRepository` con la stessa semantica del DB:
 * magic link monouso, sessioni con scadenza, collegamento uid→account, statistiche
 * che includono lo storico ospite degli uid collegati.
 */
export class InMemoryAccountsRepository implements AccountsRepository {
  readonly enabled = true;
  readonly accounts = new Map<string, AccountRow>();
  /** uid ospite → accountId */
  readonly guests = new Map<string, string>();
  /** token_hash → sessione */
  readonly sessions = new Map<string, StoredSession>();
  /** token_hash → magic link */
  readonly magicLinks = new Map<string, StoredMagicLink>();
  readonly matches = new Map<string, StoredMatch>();

  /** Se valorizzato, ogni operazione lancia AccountsUnavailableError (DB giù). */
  failWith: Error | null = null;
  ensureReadyCalls = 0;
  closed = false;

  private guard(): void {
    if (this.failWith) throw new AccountsUnavailableError(this.failWith);
  }

  private findAccount(predicate: (account: AccountRow) => boolean): AccountRow | null {
    for (const account of this.accounts.values()) {
      if (predicate(account)) return { ...account };
    }
    return null;
  }

  async ensureReady(): Promise<void> {
    this.ensureReadyCalls += 1;
    this.guard();
  }

  async close(): Promise<void> {
    this.closed = true;
  }

  async findAccountBySession(tokenHash: string, nowMs: number): Promise<AccountRow | null> {
    this.guard();
    const session = this.sessions.get(tokenHash);
    if (!session || session.expiresAt <= nowMs) return null;
    const account = this.accounts.get(session.accountId);
    return account ? { ...account } : null;
  }

  async createAuthSession(tokenHash: string, accountId: string, expiresAt: Date): Promise<void> {
    this.guard();
    this.sessions.set(tokenHash, { accountId, expiresAt: expiresAt.getTime() });
  }

  async deleteAuthSession(tokenHash: string): Promise<void> {
    this.guard();
    this.sessions.delete(tokenHash);
  }

  async insertMagicLink(tokenHash: string, email: string, expiresAt: Date): Promise<void> {
    this.guard();
    this.magicLinks.set(tokenHash, { email, expiresAt: expiresAt.getTime(), usedAt: null });
  }

  async consumeMagicLink(tokenHash: string, nowMs: number): Promise<string | null> {
    this.guard();
    const link = this.magicLinks.get(tokenHash);
    if (!link || link.usedAt !== null || link.expiresAt <= nowMs) return null;
    link.usedAt = nowMs;
    return link.email;
  }

  async findOrCreateAccountByEmail(email: string): Promise<AccountRow> {
    this.guard();
    const existing = this.findAccount((a) => a.email === email);
    if (existing) return existing;
    const account: AccountRow = {
      id: randomUUID(),
      email,
      display_name: null,
      avatar_url: null,
      google_sub: null,
      provider: 'email',
      created_at: new Date().toISOString(),
    };
    this.accounts.set(account.id, account);
    return { ...account };
  }

  async findAccountByGoogleSub(sub: string): Promise<AccountRow | null> {
    this.guard();
    return this.findAccount((a) => a.google_sub === sub);
  }

  async upsertGoogleAccount(input: GoogleAccountInput): Promise<AccountRow> {
    this.guard();
    const existing = this.findAccount((a) => a.email === input.email);
    if (existing) {
      const merged: AccountRow = {
        ...existing,
        google_sub: existing.google_sub ?? input.googleSub,
        display_name: input.displayName ?? existing.display_name,
        avatar_url: input.avatarUrl ?? existing.avatar_url,
        provider: 'google',
      };
      this.accounts.set(merged.id, merged);
      return { ...merged };
    }
    const account: AccountRow = {
      id: input.id,
      email: input.email,
      display_name: input.displayName,
      avatar_url: input.avatarUrl,
      google_sub: input.googleSub,
      provider: 'google',
      created_at: new Date().toISOString(),
    };
    this.accounts.set(account.id, account);
    return { ...account };
  }

  async updateGoogleProfile(accountId: string, profile: GoogleProfileUpdate): Promise<AccountRow | null> {
    this.guard();
    const existing = this.accounts.get(accountId);
    if (!existing) return null;
    const updated: AccountRow = {
      ...existing,
      display_name: profile.displayName ?? existing.display_name,
      avatar_url: profile.avatarUrl ?? existing.avatar_url,
      provider: 'google',
    };
    this.accounts.set(accountId, updated);
    return { ...updated };
  }

  async linkGuest(uid: string, accountId: string): Promise<void> {
    this.guard();
    this.guests.set(uid, accountId);
  }

  async exportAccounts(nowMs: number): Promise<AccountsExport> {
    this.guard();
    return {
      accounts: [...this.accounts.values()].map((a) => ({
        id: a.id,
        email: a.email,
        displayName: a.display_name,
        avatarUrl: a.avatar_url,
        googleSub: a.google_sub,
        provider: a.provider,
        createdAt: toMillis(a.created_at),
      })),
      sessions: [...this.sessions]
        .filter(([, s]) => s.expiresAt > nowMs)
        .map(([tokenHash, s]) => ({ tokenHash, accountId: s.accountId, expiresAt: s.expiresAt })),
    };
  }

  async recordMatch(summary: MatchSummary): Promise<boolean> {
    this.guard();
    const clean = sanitizeMatchSummary(summary);
    if (!clean) return false;
    if (this.matches.has(clean.id)) return false;
    this.matches.set(clean.id, {
      id: clean.id,
      themeId: clean.themeId,
      finishedAt: clean.finishedAt,
      summary: clean,
      players: clean.players.map((p) => ({
        playerId: p.playerId,
        accountId: this.guests.get(p.playerId) ?? null,
        name: p.name,
        tokenId: p.tokenId,
        cash: p.cash,
        netWorth: p.netWorth,
        winner: p.winner,
      })),
    });
    return true;
  }

  async getAccountStats(accountId: string): Promise<AccountStats> {
    this.guard();
    const linkedUids = new Set<string>();
    for (const [uid, linked] of this.guests) {
      if (linked === accountId) linkedUids.add(uid);
    }
    const belongs = (p: StoredMatchPlayer): boolean =>
      p.accountId === accountId || linkedUids.has(p.playerId);

    let wins = 0;
    const wonMatchIds = new Set<string>();
    const relevant: StoredMatch[] = [];
    for (const match of this.matches.values()) {
      const mine = match.players.filter(belongs);
      if (mine.length === 0) continue;
      relevant.push(match);
      if (mine.some((p) => p.winner) && !wonMatchIds.has(match.id)) {
        wonMatchIds.add(match.id);
        wins += 1;
      }
    }
    const matches = relevant.length;
    relevant.sort((a, b) => b.finishedAt - a.finishedAt);
    const recentMatches: MatchSummary[] = relevant.slice(0, 10).map((match) => ({
      id: match.id,
      themeId: match.themeId as MatchSummary['themeId'],
      finishedAt: match.finishedAt,
      players: match.players.map(
        (p): MatchPlayerSummary => ({
          playerId: p.playerId,
          name: p.name,
          tokenId: p.tokenId as MatchPlayerSummary['tokenId'],
          cash: p.cash,
          netWorth: p.netWorth,
          winner: p.winner,
        }),
      ),
    }));
    return { matches, wins, winRate: computeWinRate(wins, matches), recentMatches };
  }
}

/* -------------------------------------------------------------------------- */
/*                       Pool finto per test di AccountStore                  */
/* -------------------------------------------------------------------------- */

export interface QueryCall {
  text: string;
  params: unknown[];
}

export type QueryResponder = (
  text: string,
  params: unknown[],
) => { rows: Record<string, unknown>[] } | undefined;

/** Pool pg finto: registra le query e risponde tramite `responder`. */
export class ScriptedPool implements PoolLike {
  readonly calls: QueryCall[] = [];
  endCalls = 0;
  connectCalls = 0;
  private responder: QueryResponder;
  onErrorListener: ((err: Error) => void) | null = null;

  constructor(responder: QueryResponder = () => ({ rows: [] })) {
    this.responder = responder;
  }

  setResponder(responder: QueryResponder): void {
    this.responder = responder;
  }

  on(event: 'error', listener: (err: Error) => void): unknown {
    if (event === 'error') this.onErrorListener = listener;
    return this;
  }

  async query<R = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<QueryResultLike<R>> {
    this.calls.push({ text, params });
    const result = this.responder(text, params);
    return { rows: (result?.rows ?? []) as R[] };
  }

  async connect(): Promise<PoolClientLike> {
    this.connectCalls += 1;
    return {
      query: <R = Record<string, unknown>>(text: string, params?: unknown[]) => this.query<R>(text, params),
      release: () => undefined,
    };
  }

  async end(): Promise<void> {
    this.endCalls += 1;
  }

  /** Query registrate che contengono `fragment` (case-insensitive). */
  callsMatching(fragment: string): QueryCall[] {
    const needle = fragment.toLowerCase();
    return this.calls.filter((call) => call.text.toLowerCase().includes(needle));
  }
}
