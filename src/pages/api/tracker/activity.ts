import type { APIRoute } from 'astro';
import { database } from '../../../server/db';
import { sharedRateLimit } from '../../../server/redis';
import { isEvmAddress, isSolanaAddress, loadWalletActivity, ProviderError, walletKey, zerionConfigured, type WalletTrade } from '../../../server/wallet-data';
import { clientIp } from '../../../server/client-ip';

export const prerender = false;

/**
 * Trades the real-time webhooks delivered that Zerion hasn't indexed yet (it can lag a minute or two
 * and its results are cached), so the Live feed updates as fast as the alerts.
 */
async function recentWebhookTrades(wallet: string, newestKnownMs: number, knownHashes: Set<string>): Promise<WalletTrade[]> {
  const db = database();
  if (!db) return [];
  try {
    const { rows } = await db.query(`SELECT payload FROM pico_wallet_events WHERE wallet=$1 AND occurred_at > $2 AND created_at > now() - interval '1 day'
      ORDER BY occurred_at DESC LIMIT 20`, [walletKey(wallet), new Date(newestKnownMs)]);
    return rows.map((row) => row.payload as WalletTrade).filter((trade) => trade?.hash && trade.side !== 'receive' && !knownHashes.has(trade.hash));
  } catch { return []; }
}

/** Recent trades and transfers for one wallet (cached 90 seconds per wallet), plus just-delivered webhook trades. */
export const GET: APIRoute = async ({ request, url, clientAddress }) => {
  const wallet = (url.searchParams.get('wallet') || '').trim();
  if (!isEvmAddress(wallet) && !isSolanaAddress(wallet)) return Response.json({ error: 'Invalid wallet.' }, { status: 400 });
  if (!zerionConfigured()) return Response.json({ error: 'Wallet tracking is being set up.' }, { status: 503 });
  const wait = await sharedRateLimit('tracker-activity', clientIp(request, clientAddress), 60, 60);
  if (wait) return Response.json({ error: 'Too many requests. Try again shortly.' }, { status: 429, headers: { 'Retry-After': String(wait) } });
  try {
    const activity = await loadWalletActivity(wallet);
    const newest = activity.reduce((max, trade) => Math.max(max, Date.parse(trade.at) || 0), 0);
    const fresh = await recentWebhookTrades(wallet, newest, new Set(activity.map((trade) => trade.hash)));
    return Response.json({ wallet, activity: [...fresh, ...activity] }, { headers: { 'Cache-Control': 'private, max-age=15' } });
  } catch (error) {
    const status = error instanceof ProviderError ? error.status : 502;
    // Provider errors already say what happened (busy, today's limit reached, still indexing); anything else is "busy".
    const message = error instanceof ProviderError ? error.message : 'Wallet activity is busy right now. Try again in a minute.';
    return Response.json({ error: message }, { status, headers: [429, 502, 503].includes(status) ? { 'Retry-After': '60' } : {} });
  }
};
