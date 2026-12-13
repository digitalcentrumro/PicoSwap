import { database } from './db';
import { cached } from './redis';

/**
 * USD a wallet has swapped through this app, read from the swap ledger. The quote proxy uses it for gas sponsorship
 * (a wallet's first swaps only).
 */
const EVM = /^0x[a-fA-F0-9]{40}$/;
const SOLANA = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** USD swapped by this wallet (cached 20 s; Relay history lags by up to a minute). */
export async function swapVolumeUsd(wallet: string): Promise<number> {
  const db = database();
  if (!db || !(EVM.test(wallet) || SOLANA.test(wallet))) return Number.POSITIVE_INFINITY;
  const key = EVM.test(wallet) ? wallet.toLowerCase() : wallet;
  return cached(`swap-volume:${key}`, 20, async () => {
    const result = await db.query(`SELECT
      COALESCE((SELECT SUM(input_usd) FROM pico_relay_swaps WHERE request_status='success' AND wallet_address = ANY($1)),0)::float8
      + COALESCE((SELECT SUM(amount_usd) FROM pico_direct_swaps WHERE wallet_address = ANY($1)),0)::float8 AS used`, [[...new Set([wallet, key])]]);
    return Number(result.rows[0]?.used) || 0;
  });
}

/** The signed-in wallet's swap volume plus, optionally, another wallet's. */
export async function accountSwapVolumeUsd(account: { address: string }, extra?: string) {
  const own = EVM.test(account.address) ? account.address.toLowerCase() : account.address;
  const wallets = [...new Set([own, ...(extra ? [EVM.test(extra) ? extra.toLowerCase() : extra] : [])])];
  const totals = await Promise.all(wallets.map((wallet) => swapVolumeUsd(wallet).catch(() => Number.POSITIVE_INFINITY)));
  return totals.reduce((sum, value) => sum + value, 0);
}
