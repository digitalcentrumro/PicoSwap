/**
 * pico_wallet_link_log: every wallet ever linked to an account, kept after it is unlinked (a trigger on
 * pico_account_wallets writes it). The invite rules read it (api/referrals.ts): an account can never be invited by an
 * account that one of its wallets was ever linked to. (The fees v10 tables pico_level_bonuses and pico_cashout_requests
 * stay in the database but are no longer created or written: rewards were removed on 4 Dec 2026.)
 */
export const WALLET_LINK_LOG_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS pico_wallet_link_log (
    wallet text NOT NULL, account_address text NOT NULL, account_namespace text NOT NULL, first_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (wallet, account_address, account_namespace)
  );
  CREATE INDEX IF NOT EXISTS pico_wallet_link_log_account_idx ON pico_wallet_link_log (account_address, account_namespace);`;

/**
 * The trigger that fills pico_wallet_link_log, plus a backfill of today's links. Run once per process from
 * ensureDatabaseSchema only (after pico_account_wallets exists); made only when missing, so it never locks the table
 * again once there.
 */
export const WALLET_LINK_LOG_SETUP_SQL = `
  DO $setup$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'pico_log_wallet_link') THEN
      CREATE FUNCTION pico_log_wallet_link() RETURNS trigger LANGUAGE plpgsql AS $fn$
      BEGIN
        INSERT INTO pico_wallet_link_log (wallet, account_address, account_namespace) VALUES (NEW.wallet, NEW.account_address, NEW.account_namespace)
          ON CONFLICT DO NOTHING;
        RETURN NEW;
      END $fn$;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'pico_account_wallets_log') THEN
      CREATE TRIGGER pico_account_wallets_log AFTER INSERT OR UPDATE ON pico_account_wallets FOR EACH ROW EXECUTE FUNCTION pico_log_wallet_link();
    END IF;
  END $setup$;
  INSERT INTO pico_wallet_link_log (wallet, account_address, account_namespace)
    SELECT wallet, account_address, account_namespace FROM pico_account_wallets ON CONFLICT DO NOTHING;`;
