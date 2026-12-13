import { Pool } from 'pg';
import { REWARDS_START_MS } from './payout-schedule';
import { WALLET_LINK_LOG_SCHEMA_SQL, WALLET_LINK_LOG_SETUP_SQL } from './rewards-schema';

let pool: Pool | null | undefined;
let schemaReady: Promise<void> | undefined;

/** Pool size per app instance (DB_POOL_MAX, default 20). Railway Postgres allows 100 connections in total. */
function poolMax() {
  const value = Math.floor(Number(process.env.DB_POOL_MAX || import.meta.env.DB_POOL_MAX));
  return Number.isFinite(value) && value >= 1 && value <= 100 ? value : 20;
}

export function database() {
  if (pool === undefined) {
    const connectionString = process.env.DATABASE_URL || import.meta.env.DATABASE_URL;
    // statement_timeout: a stuck query fails after 15 s instead of holding a connection for ever.
    pool = connectionString ? new Pool({ connectionString, max: poolMax(), idleTimeoutMillis: 30_000, connectionTimeoutMillis: 8_000, statement_timeout: 15_000 }) : null;
    // An idle client can lose its connection (Postgres restart, network blip). Without a listener that error would
    // crash the process; log it and let the pool replace the client.
    pool?.on('error', (error) => console.error('[db] idle client error', error instanceof Error ? error.message : 'unknown'));
  }
  return pool;
}

export async function ensureDatabaseSchema() {
  const db = database();
  if (!db) throw new Error('Database is not configured.');
  schemaReady ??= db.query(`
    CREATE TABLE IF NOT EXISTS pico_wallet_challenges (
      id text PRIMARY KEY, address text NOT NULL, namespace text NOT NULL,
      message text NOT NULL, expires_at timestamptz NOT NULL, used_at timestamptz
    );
    CREATE TABLE IF NOT EXISTS pico_wallet_sessions (
      token_hash text PRIMARY KEY, address text NOT NULL, namespace text NOT NULL,
      expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS pico_wallet_sessions_expiry_idx ON pico_wallet_sessions (expires_at);
    CREATE TABLE IF NOT EXISTS pico_relay_swaps (
      request_id text PRIMARY KEY, wallet_address text NOT NULL, origin_chain_id integer,
      destination_chain_id integer, input_usd numeric, app_fee_usd numeric, operations_fee_usd numeric,
      request_status text NOT NULL, transaction_hash text, relay_scope_key text NOT NULL DEFAULT 'legacy-unscoped', created_at timestamptz NOT NULL,
      synced_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE pico_relay_swaps ADD COLUMN IF NOT EXISTS operations_fee_usd numeric;
    -- The referral reserve's part of operations_fee_usd (it pays referrers and the contest; unused money returns to
    -- Operations), so Treasury can show what PicoSwap really keeps. NULL on rows synced before it was recorded.
    ALTER TABLE pico_relay_swaps ADD COLUMN IF NOT EXISTS reserve_fee_usd numeric;
    -- What PicoSwap's Relay sponsor balance paid for the swap (the gas sponsorship's monthly budget).
    ALTER TABLE pico_relay_swaps ADD COLUMN IF NOT EXISTS sponsored_usd numeric;
    ALTER TABLE pico_relay_swaps ADD COLUMN IF NOT EXISTS relay_scope_key text NOT NULL DEFAULT 'legacy-unscoped';
    CREATE TABLE IF NOT EXISTS pico_relay_volume_requests (
      request_id text PRIMARY KEY, relay_scope_key text NOT NULL, origin_chain_id integer,
      input_usd numeric NOT NULL CHECK (input_usd > 0), request_status text NOT NULL,
      created_at timestamptz NOT NULL, synced_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS pico_relay_volume_scope_created_idx
      ON pico_relay_volume_requests (relay_scope_key, created_at) INCLUDE (origin_chain_id, input_usd, request_status, synced_at);
    CREATE TABLE IF NOT EXISTS pico_reward_snapshots (
      period_start timestamptz PRIMARY KEY, period_end timestamptz NOT NULL,
      leaderboard jsonb NOT NULL, volume_usd numeric NOT NULL, reward_pool_usd numeric NOT NULL,
      rules_version text, rules_hash text, rules_json jsonb, public_snapshot text, snapshot_hash text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE pico_reward_snapshots ADD COLUMN IF NOT EXISTS rules_version text;
    ALTER TABLE pico_reward_snapshots ADD COLUMN IF NOT EXISTS rules_hash text;
    ALTER TABLE pico_reward_snapshots ADD COLUMN IF NOT EXISTS rules_json jsonb;
    ALTER TABLE pico_reward_snapshots ADD COLUMN IF NOT EXISTS public_snapshot text;
    ALTER TABLE pico_reward_snapshots ADD COLUMN IF NOT EXISTS snapshot_hash text;
    ALTER TABLE pico_reward_snapshots ADD COLUMN IF NOT EXISTS rollover_in_usd numeric NOT NULL DEFAULT 0;
    ALTER TABLE pico_reward_snapshots ADD COLUMN IF NOT EXISTS rollover_out_usd numeric NOT NULL DEFAULT 0;
    CREATE TABLE IF NOT EXISTS pico_relay_sync_state (
      state_key text PRIMARY KEY, continuation text NOT NULL DEFAULT '', updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS pico_public_read_cache (
      cache_key text PRIMARY KEY, payload jsonb NOT NULL, refreshed_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS pico_reward_payouts (
      id bigserial PRIMARY KEY, period_start timestamptz NOT NULL,
      wallet_address text NOT NULL, amount_usd numeric NOT NULL CHECK (amount_usd > 0),
      chain_id integer NOT NULL, transaction_hash text NOT NULL UNIQUE,
      recorded_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS pico_reward_participants (
      address text NOT NULL, namespace text NOT NULL,
      public_opt_in boolean NOT NULL DEFAULT false, opted_in_at timestamptz,
      payout_address text, payout_address_confirmed_at timestamptz,
      rewards_joined boolean NOT NULL DEFAULT false, rewards_joined_at timestamptz,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (address, namespace)
    );
    ALTER TABLE pico_reward_participants ADD COLUMN IF NOT EXISTS payout_address text;
    ALTER TABLE pico_reward_participants ADD COLUMN IF NOT EXISTS payout_address_confirmed_at timestamptz;
    ALTER TABLE pico_reward_participants ADD COLUMN IF NOT EXISTS rewards_joined boolean NOT NULL DEFAULT false;
    ALTER TABLE pico_reward_participants ADD COLUMN IF NOT EXISTS rewards_joined_at timestamptz;
    CREATE TABLE IF NOT EXISTS pico_referral_profiles (
      address text NOT NULL, namespace text NOT NULL,
      referral_id text NOT NULL UNIQUE,
      public_opt_in boolean NOT NULL DEFAULT false, public_opted_in_at timestamptz,
      payout_address text, payout_address_confirmed_at timestamptz,
      referrals_joined boolean NOT NULL DEFAULT false, referrals_joined_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (address, namespace)
    );
    ALTER TABLE pico_referral_profiles ADD COLUMN IF NOT EXISTS payout_address text;
    ALTER TABLE pico_referral_profiles ADD COLUMN IF NOT EXISTS payout_address_confirmed_at timestamptz;
    ALTER TABLE pico_referral_profiles ADD COLUMN IF NOT EXISTS referrals_joined boolean NOT NULL DEFAULT false;
    ALTER TABLE pico_referral_profiles ADD COLUMN IF NOT EXISTS referrals_joined_at timestamptz;
    UPDATE pico_referral_profiles SET referrals_joined_at=payout_address_confirmed_at
      WHERE referrals_joined=true AND payout_address_confirmed_at IS NOT NULL AND referrals_joined_at IS NULL;
    ALTER TABLE pico_reward_participants ADD COLUMN IF NOT EXISTS payout_eligible_since timestamptz;
    ALTER TABLE pico_referral_profiles ADD COLUMN IF NOT EXISTS payout_eligible_since timestamptz;
    UPDATE pico_reward_participants SET payout_eligible_since=payout_address_confirmed_at
      WHERE payout_eligible_since IS NULL AND payout_address_confirmed_at IS NOT NULL;
    UPDATE pico_referral_profiles SET payout_eligible_since=payout_address_confirmed_at
      WHERE payout_eligible_since IS NULL AND payout_address_confirmed_at IS NOT NULL;
    ALTER TABLE pico_referral_profiles ADD COLUMN IF NOT EXISTS partner_share_bps integer;
    ALTER TABLE pico_referral_profiles ADD COLUMN IF NOT EXISTS partner_since timestamptz;
    ALTER TABLE pico_referral_profiles ADD COLUMN IF NOT EXISTS partner_name text;
    CREATE TABLE IF NOT EXISTS pico_partner_applications (
      id bigserial PRIMARY KEY, account_address text NOT NULL, account_namespace text NOT NULL, referral_id text,
      x_handle text, telegram_handle text, youtube text, website text, audience text, note text,
      status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')), share_bps integer,
      created_at timestamptz NOT NULL DEFAULT now(), decided_at timestamptz, decided_by text
    );
    CREATE INDEX IF NOT EXISTS pico_partner_applications_account_idx ON pico_partner_applications (account_address, account_namespace, id DESC);
    CREATE TABLE IF NOT EXISTS pico_contest_weeks (
      week_start timestamptz PRIMARY KEY, pot_usd numeric NOT NULL, rollover_in_usd numeric NOT NULL DEFAULT 0,
      rollover_out_usd numeric NOT NULL DEFAULT 0, winners jsonb NOT NULL, public_payload text NOT NULL, payload_hash text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS pico_contest_payouts (
      id bigserial PRIMARY KEY, wallet_address text NOT NULL, amount_usd numeric NOT NULL CHECK (amount_usd > 0),
      chain_id integer NOT NULL, transaction_hash text NOT NULL UNIQUE, recorded_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS pico_telegram_group_referrals (
      chat_id text PRIMARY KEY, referral_id text NOT NULL, set_by text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS pico_referral_attributions (
      referred_address text NOT NULL, referred_namespace text NOT NULL,
      referrer_address text NOT NULL, referrer_namespace text NOT NULL,
      referral_id text NOT NULL, attributed_at timestamptz NOT NULL DEFAULT now(), first_swap_at timestamptz,
      PRIMARY KEY (referred_address, referred_namespace),
      CHECK (referred_address <> referrer_address OR referred_namespace <> referrer_namespace)
    );
    CREATE INDEX IF NOT EXISTS pico_referral_attributions_referrer_idx ON pico_referral_attributions (referrer_address, referrer_namespace);
    CREATE TABLE IF NOT EXISTS pico_referral_earnings (
      request_id text PRIMARY KEY, referrer_address text NOT NULL, referrer_namespace text NOT NULL,
      referred_address text NOT NULL, operations_fee_usd numeric NOT NULL CHECK (operations_fee_usd >= 0),
      amount_usd numeric NOT NULL CHECK (amount_usd >= 0), created_at timestamptz NOT NULL
    );
    ALTER TABLE pico_referral_earnings ADD COLUMN IF NOT EXISTS level smallint NOT NULL DEFAULT 1;
    CREATE INDEX IF NOT EXISTS pico_referral_earnings_referrer_idx ON pico_referral_earnings (referrer_address, referrer_namespace, created_at DESC);
    CREATE TABLE IF NOT EXISTS pico_referral_payouts (
      id bigserial PRIMARY KEY, referral_id text NOT NULL, referrer_address text NOT NULL,
      referrer_namespace text NOT NULL, recipient_address text NOT NULL,
      amount_usd numeric NOT NULL CHECK (amount_usd > 0), chain_id integer NOT NULL,
      transaction_hash text NOT NULL UNIQUE, recorded_by text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS pico_referral_payouts_referrer_idx ON pico_referral_payouts (referrer_address, referrer_namespace, created_at DESC);
    -- Each referral payout says which program it came from. Older rows were all swap referrals.
    ALTER TABLE pico_referral_payouts ADD COLUMN IF NOT EXISTS program text NOT NULL DEFAULT 'swaps';
    -- v9 swap cashback is owed per account (not per payout address), so a payout wallet change can't pay twice.
    ALTER TABLE pico_reward_payouts ADD COLUMN IF NOT EXISTS account_address text;
    ALTER TABLE pico_reward_payouts ADD COLUMN IF NOT EXISTS account_namespace text;
    CREATE INDEX IF NOT EXISTS pico_reward_payouts_account_idx ON pico_reward_payouts (account_address, account_namespace);
    -- Payout bot runs and attempts (also created by payout-bot.ts ensurePayoutSchema): owed amounts subtract attempts in
    -- flight, and the public Rewards read them.
    CREATE TABLE IF NOT EXISTS pico_payout_runs (
      id bigserial PRIMARY KEY, kind text NOT NULL, dry_run boolean NOT NULL, status text NOT NULL DEFAULT 'running',
      started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz, report jsonb, error text
    );
    CREATE TABLE IF NOT EXISTS pico_payout_attempts (
      id bigserial PRIMARY KEY, run_id bigint, kind text NOT NULL, recipient text NOT NULL,
      amount_usd numeric NOT NULL CHECK (amount_usd > 0), reference jsonb NOT NULL DEFAULT '{}'::jsonb,
      status text NOT NULL, tx_hash text UNIQUE, error text,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS pico_reward_payouts_period_idx ON pico_reward_payouts (period_start, created_at DESC);
    CREATE INDEX IF NOT EXISTS pico_relay_swaps_created_idx ON pico_relay_swaps (created_at);
    CREATE INDEX IF NOT EXISTS pico_relay_swaps_wallet_idx ON pico_relay_swaps (wallet_address, created_at);
    CREATE INDEX IF NOT EXISTS pico_relay_swaps_scope_created_idx ON pico_relay_swaps (relay_scope_key, created_at);
    CREATE TABLE IF NOT EXISTS pico_safety_observations (
      sample_id text PRIMARY KEY, chain_id integer NOT NULL, token_address text NOT NULL,
      sampled_at timestamptz NOT NULL DEFAULT now(), safety_score smallint NOT NULL CHECK (safety_score BETWEEN 0 AND 100),
      evidence_coverage smallint NOT NULL CHECK (evidence_coverage BETWEEN 0 AND 100),
      baseline_price_usd numeric NOT NULL CHECK (baseline_price_usd > 0),
      baseline_liquidity_usd numeric NOT NULL CHECK (baseline_liquidity_usd >= 0),
      outcome_7d jsonb, outcome_30d jsonb,
      outcome_7d_checks smallint NOT NULL DEFAULT 0, outcome_30d_checks smallint NOT NULL DEFAULT 0
    );
    ALTER TABLE pico_safety_observations ADD COLUMN IF NOT EXISTS outcome_7d_checks smallint NOT NULL DEFAULT 0;
    ALTER TABLE pico_safety_observations ADD COLUMN IF NOT EXISTS outcome_30d_checks smallint NOT NULL DEFAULT 0;
    CREATE INDEX IF NOT EXISTS pico_safety_observations_pending_idx ON pico_safety_observations (sampled_at)
      WHERE outcome_7d IS NULL OR outcome_30d IS NULL;
    -- Wallet tracking: wallets an account follows, the events seen for them, and alert contacts.
    CREATE TABLE IF NOT EXISTS pico_tracked_wallets (
      account_address text NOT NULL, account_namespace text NOT NULL, wallet text NOT NULL,
      label text, alerts boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (account_address, account_namespace, wallet)
    );
    CREATE INDEX IF NOT EXISTS pico_tracked_wallets_wallet_idx ON pico_tracked_wallets (wallet) WHERE alerts;
    CREATE TABLE IF NOT EXISTS pico_wallet_events (
      wallet text NOT NULL, tx_hash text NOT NULL, occurred_at timestamptz NOT NULL, payload jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (wallet, tx_hash)
    );
    CREATE INDEX IF NOT EXISTS pico_wallet_events_recent_idx ON pico_wallet_events (wallet, occurred_at DESC);
    CREATE TABLE IF NOT EXISTS pico_alert_contacts (
      account_address text NOT NULL, account_namespace text NOT NULL,
      email text, email_verified_at timestamptz, email_token_hash text, email_token_expires_at timestamptz,
      telegram_chat_id text, last_alert_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (account_address, account_namespace)
    );
    CREATE TABLE IF NOT EXISTS pico_alert_webhooks (
      provider text NOT NULL, network text NOT NULL, webhook_id text NOT NULL, signing_key text,
      addresses jsonb NOT NULL DEFAULT '[]', updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (provider, network)
    );
    CREATE TABLE IF NOT EXISTS pico_alert_digest (
      account_address text NOT NULL, account_namespace text NOT NULL, line text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
    );
    -- Email alerts were removed on 23 Nov 2026 (alerts are instant: Telegram and push). Saved addresses are erased
    -- (owner's decision) and nothing collects them again; runs on every start, so it is a no-op once clean.
    UPDATE pico_alert_contacts SET email = NULL, email_verified_at = NULL, email_token_hash = NULL, email_token_expires_at = NULL
      WHERE email IS NOT NULL OR email_verified_at IS NOT NULL OR email_token_hash IS NOT NULL OR email_token_expires_at IS NOT NULL;
    DELETE FROM pico_alert_digest;
    CREATE TABLE IF NOT EXISTS pico_push_subscriptions (
      endpoint text PRIMARY KEY, account_address text NOT NULL, account_namespace text NOT NULL,
      p256dh text NOT NULL, auth text NOT NULL, kinds text[] NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS pico_push_subscriptions_account_idx ON pico_push_subscriptions (account_address, account_namespace);
    CREATE TABLE IF NOT EXISTS pico_season_bonuses (
      payout_address text NOT NULL, season_end timestamptz NOT NULL,
      streak_weeks_max int NOT NULL DEFAULT 0, streak_bonus double precision NOT NULL DEFAULT 0,
      quest_bonus double precision NOT NULL DEFAULT 0, team_bonus double precision NOT NULL DEFAULT 0,
      updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (payout_address, season_end)
    );
    CREATE TABLE IF NOT EXISTS pico_quest_completions (
      payout_address text NOT NULL, week_start timestamptz NOT NULL, quest_id text NOT NULL,
      completed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (payout_address, week_start, quest_id)
    );
    CREATE TABLE IF NOT EXISTS pico_teams (
      id bigserial PRIMARY KEY, name text NOT NULL, tag text NOT NULL UNIQUE, invite_code text NOT NULL UNIQUE,
      owner_payout text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS pico_teams_name_idx ON pico_teams (lower(name));
    CREATE TABLE IF NOT EXISTS pico_team_members (
      team_id bigint NOT NULL REFERENCES pico_teams(id) ON DELETE CASCADE, payout_address text NOT NULL,
      season_end timestamptz NOT NULL, joined_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (payout_address, season_end)
    );
    CREATE INDEX IF NOT EXISTS pico_team_members_team_idx ON pico_team_members (team_id, season_end);
    CREATE TABLE IF NOT EXISTS pico_direct_swaps (
      tx_hash text PRIMARY KEY, source text NOT NULL, chain_id bigint NOT NULL, wallet_address text NOT NULL,
      sell_token text NOT NULL, buy_token text NOT NULL, sell_symbol text NOT NULL DEFAULT '', buy_symbol text NOT NULL DEFAULT '',
      sell_amount text NOT NULL DEFAULT '', buy_amount text NOT NULL DEFAULT '', amount_usd double precision, fee_bps int NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS pico_direct_swaps_wallet_idx ON pico_direct_swaps (wallet_address, created_at DESC);
    -- Limit orders and DCA placed through PicoSwap (CoW on EVM, Jupiter Trigger/Recurring on Solana), recorded when they
    -- are placed and verified, and their fills, synced from CoW's and Jupiter's own APIs (server/order-fills.ts). Fills
    -- feed the public daily stats; nothing here is client-reported except the CoW order id, which is checked with CoW.
    -- Display preferences of a signed-in wallet (e.g. the desktop sidebar collapsed or open), so they follow it to
    -- every device (/api/account/prefs).
    -- Wallets linked to a signed-in account, proven by that wallet's signature.
    CREATE TABLE IF NOT EXISTS pico_account_wallets (
      wallet text PRIMARY KEY, account_address text NOT NULL, account_namespace text NOT NULL, linked_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS pico_account_wallets_account_idx ON pico_account_wallets (account_address, account_namespace);
    -- Wallets an account added itself (kind 'linked': they sign in to it) next to the automatic trading wallet.
    ALTER TABLE pico_account_wallets ADD COLUMN IF NOT EXISTS wallet_namespace text NOT NULL DEFAULT 'eip155';
    ALTER TABLE pico_account_wallets ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'trading';
    -- The wallet that signed a session in, when it is a linked wallet of the account (it signs protected changes).
    ALTER TABLE pico_wallet_sessions ADD COLUMN IF NOT EXISTS signer_address text;
    ALTER TABLE pico_wallet_sessions ADD COLUMN IF NOT EXISTS signer_namespace text;
    -- Sessions: the device they came from and when they were last used (Settings → Sign-in & security).
    ALTER TABLE pico_wallet_sessions ADD COLUMN IF NOT EXISTS device text;
    ALTER TABLE pico_wallet_sessions ADD COLUMN IF NOT EXISTS last_used_at timestamptz;
    ALTER TABLE pico_wallet_sessions ADD COLUMN IF NOT EXISTS privy_user_id text;
    ALTER TABLE pico_wallet_sessions ADD COLUMN IF NOT EXISTS privy_session_id text;
    CREATE TABLE IF NOT EXISTS pico_account_prefs (
      account_address text NOT NULL, account_namespace text NOT NULL, prefs jsonb NOT NULL DEFAULT '{}'::jsonb,
      updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (account_address, account_namespace)
    );
    CREATE TABLE IF NOT EXISTS pico_order_watch (
      order_id text PRIMARY KEY, venue text NOT NULL, kind text NOT NULL, chain_id bigint NOT NULL, wallet_address text NOT NULL,
      fee_bps int NOT NULL DEFAULT 0, open_tx text, status text NOT NULL DEFAULT 'open', created_at timestamptz NOT NULL DEFAULT now(),
      checked_at timestamptz, closed_at timestamptz
    );
    CREATE INDEX IF NOT EXISTS pico_order_watch_status_idx ON pico_order_watch (status, checked_at);
    CREATE TABLE IF NOT EXISTS pico_order_fills (
      fill_id text PRIMARY KEY, order_id text NOT NULL, venue text NOT NULL, kind text NOT NULL, chain_id bigint NOT NULL,
      wallet_address text NOT NULL, tx_hash text NOT NULL, sell_token text NOT NULL, buy_token text NOT NULL,
      sell_amount double precision NOT NULL, buy_amount double precision NOT NULL, amount_usd double precision, fee_usd double precision NOT NULL DEFAULT 0,
      filled_at timestamptz NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS pico_order_fills_day_idx ON pico_order_fills (filled_at);
    -- First sign-in and first trade per wallet (onboarding). Filled once with every wallet already known, so existing
    -- users never count as new.
    CREATE TABLE IF NOT EXISTS pico_first_seen (
      address text NOT NULL, kind text NOT NULL, first_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (address, kind)
    );
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pico_first_seen) THEN
        INSERT INTO pico_first_seen (address, kind) SELECT DISTINCT address, 'signin' FROM pico_wallet_sessions ON CONFLICT DO NOTHING;
        INSERT INTO pico_first_seen (address, kind) SELECT DISTINCT CASE WHEN lower(wallet_address) LIKE '0x%' THEN lower(wallet_address) ELSE wallet_address END, 'trade'
          FROM pico_relay_swaps WHERE request_status = 'success' ON CONFLICT DO NOTHING;
        INSERT INTO pico_first_seen (address, kind) SELECT DISTINCT CASE WHEN lower(wallet_address) LIKE '0x%' THEN lower(wallet_address) ELSE wallet_address END, 'trade'
          FROM pico_direct_swaps ON CONFLICT DO NOTHING;
        INSERT INTO pico_first_seen (address, kind) VALUES ('-', 'backfilled') ON CONFLICT DO NOTHING;
      END IF;
    END $$;
    -- The wallet link log of the invite rules (server/rewards-schema.ts).
    ${WALLET_LINK_LOG_SCHEMA_SQL}
    ${WALLET_LINK_LOG_SETUP_SQL}
    -- Referral earnings start at public launch. Remove prelaunch test earnings, but never once a payout exists.
    DELETE FROM pico_referral_earnings WHERE created_at < to_timestamp(${REWARDS_START_MS / 1000})
      AND NOT EXISTS (SELECT 1 FROM pico_referral_payouts);
  `).then(() => undefined).catch((error) => { schemaReady = undefined; throw error; });
  await schemaReady;
}

export function normalizeAccountAddress(address: string, namespace: string) {
  return namespace === 'eip155' ? address.toLowerCase() : address;
}
