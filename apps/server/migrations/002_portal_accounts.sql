-- 002_portal_accounts.sql
-- Con PORTAL_SECRET gli account stanno nel portale: account_id puo' indicare un account che qui non c'e'.
-- Toglie solo il vincolo: nessuna riga viene modificata o eliminata. Idempotente.

ALTER TABLE account_guests DROP CONSTRAINT IF EXISTS account_guests_account_id_fkey;
ALTER TABLE match_players DROP CONSTRAINT IF EXISTS match_players_account_id_fkey;
