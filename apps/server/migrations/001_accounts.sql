-- 001_accounts.sql
-- Account, sessioni account, magic link e storico partite (A10).
-- Migrazione idempotente: puo' essere rieseguita a ogni avvio / da `db/migrate.ts`.

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT,
  avatar_url TEXT,
  google_sub TEXT UNIQUE,
  provider TEXT NOT NULL DEFAULT 'email',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Sicurezza per database creati con una versione precedente dello schema.
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'email';

-- Collega la sessione ospite (cookie mono_sid, uid = playerId) all'account.
CREATE TABLE IF NOT EXISTS account_guests (
  uid TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  linked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS account_guests_account_id_idx ON account_guests (account_id);

-- Sessioni account: in DB viaggia solo l'hash SHA-256 del token del cookie mono_account.
CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS auth_sessions_account_id_idx ON auth_sessions (account_id);
CREATE INDEX IF NOT EXISTS auth_sessions_expires_at_idx ON auth_sessions (expires_at);

-- Magic link monouso: hash del token, scadenza 15 minuti, used_at per il consumo atomico.
CREATE TABLE IF NOT EXISTS magic_links (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS magic_links_email_idx ON magic_links (email);

-- Storico partite concluse: una riga per partita (id = MatchSummary.id), summary JSONB completo.
CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  theme_id TEXT NOT NULL,
  finished_at TIMESTAMPTZ NOT NULL,
  summary JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS matches_finished_at_idx ON matches (finished_at DESC);

-- Un riga per giocatore della partita; account_id = account_guests.uid del playerId al salvataggio (null = ospite).
CREATE TABLE IF NOT EXISTS match_players (
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  token TEXT,
  cash INTEGER NOT NULL,
  net_worth INTEGER NOT NULL,
  winner BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (match_id, player_id)
);

CREATE INDEX IF NOT EXISTS match_players_account_id_idx ON match_players (account_id);
CREATE INDEX IF NOT EXISTS match_players_player_id_idx ON match_players (player_id);
