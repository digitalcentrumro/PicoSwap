/** Every minute: the Relay swap ledger (server/relay-ledger.ts). No rewards since 4 Dec 2026 (the heartbeat keeps its old name). */
import { heartbeat } from './heartbeat';
import type { PoolClient } from 'pg';
import { database } from './db';
import { isDraining } from './shutdown';

const REWARDS_SYNC_LOCK_KEY = 73_041_119;
const SYNC_INTERVAL_MS = 60_000;

let started = false;
let inFlight = false;

async function refreshRewardsAndReferrals() {
  if (inFlight || isDraining()) return;
  inFlight = true;
  const db = database();
  if (!db) { inFlight = false; return; }

  let lockClient: PoolClient | undefined;
  let locked = false;
  try {
    lockClient = await db.connect();
    const lock = await lockClient.query('SELECT pg_try_advisory_lock($1::bigint) AS locked', [REWARDS_SYNC_LOCK_KEY]);
    locked = lock.rows[0]?.locked === true;
    if (!locked) return;

    const { syncRelayLedger } = await import('./relay-ledger');
    await syncRelayLedger();
    heartbeat('REWARDS');
  } catch (error) {
    console.error('Scheduled Relay ledger refresh failed', error instanceof Error ? error.message : 'unknown');
  } finally {
    if (locked && lockClient) {
      try { await lockClient.query('SELECT pg_advisory_unlock($1::bigint)', [REWARDS_SYNC_LOCK_KEY]); }
      catch (error) { console.error('Could not release rewards sync lock', error instanceof Error ? error.message : 'unknown'); }
    }
    lockClient?.release();
    inFlight = false;
  }
}

export function startRewardsSyncScheduler() {
  if (started || process.env.PICOSWAP_REWARDS_SYNC_ENABLED !== 'true' || !process.env.RELAY_API_KEY) return;
  started = true;
  const startupRun = setTimeout(() => { void refreshRewardsAndReferrals(); }, 3_000);
  startupRun.unref?.();
  const interval = setInterval(() => { void refreshRewardsAndReferrals(); }, SYNC_INTERVAL_MS);
  interval.unref?.();
}
