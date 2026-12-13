import { LIMITS } from '../lib/limits';

/**
 * Wallets an account can follow in Tracker: one fixed limit for every account (lib/limits.ts). Accounts already
 * following more keep them; they can't add more until they're under the limit. Also keeps real-time alert costs predictable.
 * `level` and `next` stay in the shape for older callers and are always empty.
 */
export type FollowAllowance = { limit: number; level: string; next: { level: string; limit: number } | null };

export async function followAllowance(_account: { address: string; namespace: string }): Promise<FollowAllowance> {
  return { limit: LIMITS.trackerWallets, level: '', next: null };
}
