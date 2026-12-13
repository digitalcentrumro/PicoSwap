import { heartbeat } from './heartbeat';
import { database, ensureDatabaseSchema } from './db';
import { tryLock } from './redis';

/**
 * Daily data clean-up, matching the retention table in the Privacy Policy.
 * Runs inside the web service; a Redis lock makes sure only one instance (replica) does the work per day.
 */
const CHECK_EVERY_MS = 60 * 60_000;
let started = false;

export async function runRetentionOnce() {
  const db = database();
  if (!db) return;
  if (!(await tryLock('retention-daily', 23 * 3600))) return;
  try {
    await ensureDatabaseSchema();
    const steps: Array<[string, string]> = [
      ['expired sessions', 'DELETE FROM pico_wallet_sessions WHERE expires_at < now()'],
      ['old sign-in challenges', "DELETE FROM pico_wallet_challenges WHERE expires_at < now() - interval '1 day'"],
      ['unconfirmed alert emails', `UPDATE pico_alert_contacts SET email=NULL, email_token_hash=NULL, email_token_expires_at=NULL, updated_at=now()
        WHERE email IS NOT NULL AND email_verified_at IS NULL AND updated_at < now() - interval '7 days'`],
      ['empty alert contacts', 'DELETE FROM pico_alert_contacts WHERE email IS NULL AND telegram_chat_id IS NULL'],
      ['tracker events', "DELETE FROM pico_wallet_events WHERE occurred_at < now() - interval '30 days'"],
      ['stale alert digests', "DELETE FROM pico_alert_digest WHERE created_at < now() - interval '2 days'"],
      // Swap, reward, referral and payout records: 5 years, for accounting and tax.
      ['swap records', "DELETE FROM pico_relay_swaps WHERE created_at < now() - interval '5 years'"],
      ['volume records', "DELETE FROM pico_relay_volume_requests WHERE created_at < now() - interval '5 years'"],
      ['reward snapshots', "DELETE FROM pico_reward_snapshots WHERE created_at < now() - interval '5 years'"],
      ['referral earnings', "DELETE FROM pico_referral_earnings WHERE created_at < now() - interval '5 years'"],
      ['referral payouts', "DELETE FROM pico_referral_payouts WHERE created_at < now() - interval '5 years'"],
      ['reward payouts', "DELETE FROM pico_reward_payouts WHERE created_at < now() - interval '5 years'"],
    ];
    const removed: string[] = [];
    for (const [label, sql] of steps) {
      try {
        const result = await db.query(sql);
        if (result.rowCount) removed.push(`${label}: ${result.rowCount}`);
      } catch (error) {
        console.error(`Retention step failed (${label})`, error instanceof Error ? error.message : 'unknown');
      }
    }
    if (removed.length) console.info('Retention clean-up', removed.join(', '));
    heartbeat('RETENTION');
  } catch (error) {
    console.error('Retention clean-up failed', error instanceof Error ? error.message : 'unknown');
  }
}

export function startRetentionScheduler() {
  if (started || process.env.PICOSWAP_RETENTION_ENABLED === 'false') return;
  started = true;
  const first = setTimeout(() => { void runRetentionOnce(); }, 90_000);
  first.unref?.();
  const interval = setInterval(() => { void runRetentionOnce(); }, CHECK_EVERY_MS);
  interval.unref?.();
}
