import { createHash, randomBytes } from 'node:crypto';
import type {
  AccountInfo,
  MatchPlayerSummary,
  MatchSummary,
  ThemeId,
  TokenId,
} from '@monopoly/protocol';
import type { AccountRow, MatchPlayerRow, MatchRow } from './types.js';

/* -------------------------------------------------------------------------- */
/*                                  Costanti                                  */
/* -------------------------------------------------------------------------- */

/** Nome del cookie di sessione account (token opaco, hash SHA-256 in DB). */
export const ACCOUNT_COOKIE = 'mono_account';

/** Durata del magic link: 15 minuti. */
export const MAGIC_LINK_TTL_MINUTES = 15;
export const MAGIC_LINK_TTL_MS = MAGIC_LINK_TTL_MINUTES * 60 * 1000;

/** Durata della sessione account: 30 giorni. */
export const AUTH_SESSION_TTL_DAYS = 30;
export const AUTH_SESSION_TTL_MS = AUTH_SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;
export const AUTH_SESSION_MAX_AGE_SECONDS = AUTH_SESSION_TTL_DAYS * 24 * 60 * 60;

/** Byte di entropia per i token (magic link, sessione account). */
export const TOKEN_BYTES = 32;

/** Tema di riserva per riepiloghi salvati senza tema valido. */
export const FALLBACK_THEME_ID: ThemeId = 'classic';
export const FALLBACK_TOKEN_ID: TokenId = 'tophat';

const VALID_THEME_IDS: ReadonlySet<string> = new Set<string>(['classic', 'cc']);
const VALID_TOKEN_IDS: ReadonlySet<string> = new Set<string>([
  'tophat',
  'car',
  'dog',
  'ship',
  'boot',
  'thimble',
  'iron',
  'wheelbarrow',
]);

/* -------------------------------------------------------------------------- */
/*                                    Email                                   */
/* -------------------------------------------------------------------------- */

const LOCAL_PART_RE = /^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+$/;
const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Validazione email volutamente semplice e deterministica:
 * una sola chiocciola, parte locale 1..64, dominio con almeno un punto e TLD >= 2.
 * Non pretende di implementare RFC 5322: serve solo a scartare input palesemente errati.
 */
export function isValidEmail(email: unknown): email is string {
  if (typeof email !== 'string') return false;
  const value = email.toLowerCase();
  if (value.length < 6 || value.length > 254) return false;
  if (/\s/.test(value)) return false;
  if (value.indexOf('@') <= 0 || value.indexOf('@') !== value.lastIndexOf('@')) return false;
  const at = value.indexOf('@');
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  if (local.length < 1 || local.length > 64 || domain.length < 3 || domain.length > 253) return false;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  if (!LOCAL_PART_RE.test(local)) return false;
  if (!domain.includes('.')) return false;
  const labels = domain.split('.');
  for (const label of labels) {
    if (label.length < 1 || label.length > 63 || !DOMAIN_LABEL_RE.test(label)) return false;
  }
  const tld = labels[labels.length - 1] ?? '';
  if (tld.length < 2 || /^[0-9]+$/.test(tld)) return false;
  return true;
}

/**
 * Normalizza un'email (trim + minuscolo) e restituisce null se non valida.
 * Usata come unica porta d'ingresso per email provenienti da HTTP o provider OAuth.
 */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase();
  return isValidEmail(normalized) ? normalized : null;
}

/* -------------------------------------------------------------------------- */
/*                              Token e scadenze                              */
/* -------------------------------------------------------------------------- */

/** Genera un token casuale crittograficamente sicuro, base64url (43 char con 32 byte). */
export function generateToken(bytes: number = TOKEN_BYTES): string {
  const size = Number.isInteger(bytes) && bytes >= 16 && bytes <= 64 ? bytes : TOKEN_BYTES;
  return randomBytes(size).toString('base64url');
}

/** Hash SHA-256 esadecimale (64 char): è ciò che viene salvato in DB al posto del token. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Scadenza di un magic link emesso a `nowMs`. */
export function magicLinkExpiry(nowMs: number): Date {
  return new Date(nowMs + MAGIC_LINK_TTL_MS);
}

/** Scadenza di una sessione account emessa a `nowMs`. */
export function authSessionExpiry(nowMs: number): Date {
  return new Date(nowMs + AUTH_SESSION_TTL_MS);
}

/** Converte Date / stringa ISO / numero in millisecondi (0 se non interpretabile). */
export function toMillis(value: Date | string | number | null | undefined): number {
  if (value instanceof Date) {
    const t = value.getTime();
    return Number.isFinite(t) ? t : 0;
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') {
    if (value.trim() === '') return 0;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

/** True se la scadenza è passata (o coincide con `nowMs`). */
export function isExpired(expiresAt: Date | string | number, nowMs: number): boolean {
  const ms = toMillis(expiresAt);
  return ms <= 0 || ms <= nowMs;
}

/** Normalizza l'URL pubblico rimuovendo gli slash finali. */
export function normalizePublicUrl(publicUrl: string): string {
  const trimmed = publicUrl.trim().replace(/\/+$/, '');
  return trimmed || 'http://localhost:5173';
}

/** Link completo di verifica magic link: `${PUBLIC_URL}/api/auth/magic-link/verify?token=...`. */
export function buildMagicLinkUrl(publicUrl: string, token: string, next: string | null = null): string {
  const url = `${normalizePublicUrl(publicUrl)}/api/auth/magic-link/verify?token=${encodeURIComponent(token)}`;
  return next ? `${url}&next=${encodeURIComponent(next)}` : url;
}

/** Pagina del portale a cui tornare dopo l'accesso: solo la home o una lobby, mai altri siti. */
export function parseLoginNext(raw: unknown): string | null {
  return typeof raw === 'string' && /^\/(?:r\/[A-Z0-9]{6})?$/.test(raw) ? raw : null;
}

/* -------------------------------------------------------------------------- */
/*                        AccountInfo e riepiloghi partita                    */
/* -------------------------------------------------------------------------- */

/** Converte una riga `accounts` nel tipo pubblico `AccountInfo` (mai esporre altri campi). */
export function toAccountInfo(row: AccountRow): AccountInfo {
  const hasGoogle = typeof row.google_sub === 'string' && row.google_sub !== '';
  const provider: AccountInfo['provider'] = row.provider === 'google' || hasGoogle ? 'google' : 'email';
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name ?? null,
    avatarUrl: row.avatar_url ?? null,
    provider,
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function roundInt(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value);
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return Math.round(parsed);
  }
  return 0;
}

export function normalizeThemeId(value: unknown): ThemeId {
  return typeof value === 'string' && VALID_THEME_IDS.has(value) ? (value as ThemeId) : FALLBACK_THEME_ID;
}

export function normalizeTokenId(value: unknown): TokenId {
  return typeof value === 'string' && VALID_TOKEN_IDS.has(value) ? (value as TokenId) : FALLBACK_TOKEN_ID;
}

function cleanText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  // Rimuove caratteri di controllo e compatta gli spazi.
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

/**
 * Valida e normalizza un `MatchSummary` prima di salvarlo su DB.
 * Restituisce null se mancano i campi minimi (id, finishedAt, players).
 */
export function sanitizeMatchSummary(value: unknown): MatchSummary | null {
  const rec = asRecord(value);
  if (!rec) return null;
  const id = cleanText(rec.id, 128);
  if (!id) return null;
  const finishedAt = typeof rec.finishedAt === 'number' && Number.isFinite(rec.finishedAt) ? rec.finishedAt : NaN;
  if (!Number.isFinite(finishedAt)) return null;
  if (!Array.isArray(rec.players)) return null;
  const players: MatchPlayerSummary[] = [];
  for (const raw of rec.players) {
    const p = asRecord(raw);
    if (!p) continue;
    const playerId = cleanText(p.playerId, 128);
    if (!playerId) continue;
    players.push({
      playerId,
      name: cleanText(p.name, 80) || playerId,
      tokenId: normalizeTokenId(p.tokenId),
      cash: roundInt(p.cash),
      netWorth: roundInt(p.netWorth),
      winner: p.winner === true,
    });
  }
  return {
    id,
    themeId: normalizeThemeId(rec.themeId),
    finishedAt,
    players,
  };
}

/** Percentuale di vittorie (0..1); 0 se non ci sono partite. */
export function computeWinRate(wins: number, matches: number): number {
  if (!Number.isFinite(wins) || !Number.isFinite(matches) || matches <= 0 || wins <= 0) return 0;
  const rate = wins / matches;
  return rate > 1 ? 1 : rate;
}

/**
 * Ricostruisce il `MatchSummary` di una partita salvata:
 * usa le righe `match_players` se presenti, altrimenti il JSONB `matches.summary`.
 */
export function summaryFromPlayerRows(row: MatchRow, players: MatchPlayerRow[]): MatchSummary {
  const id = cleanText(row.id, 128);
  const themeId = normalizeThemeId(row.theme_id);
  const finishedAt = toMillis(row.finished_at);
  if (players.length > 0) {
    const mapped: MatchPlayerSummary[] = [];
    for (const p of players) {
      const playerId = cleanText(p.player_id, 128);
      if (!playerId) continue;
      mapped.push({
        playerId,
        name: cleanText(p.name, 80) || playerId,
        tokenId: normalizeTokenId(p.token),
        cash: roundInt(p.cash),
        netWorth: roundInt(p.net_worth),
        winner: p.winner === true,
      });
    }
    if (mapped.length > 0) return { id, themeId, finishedAt, players: mapped };
  }
  let stored: unknown = row.summary;
  if (typeof stored === 'string') {
    try {
      stored = JSON.parse(stored);
    } catch {
      stored = null;
    }
  }
  const parsed = sanitizeMatchSummary(stored);
  if (parsed) return parsed;
  return { id, themeId, finishedAt, players: [] };
}
