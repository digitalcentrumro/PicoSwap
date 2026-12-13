import { jupiterFetch } from './jupiter-api';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { database, ensureDatabaseSchema } from './db';
import { pushToAccount } from './push';
import { tryLock } from './redis';
import { isEvmAddress, isSolanaAddress, QUOTE_SYMBOLS, alertWorthy, type WalletTrade } from './wallet-data';
import { swapOrigin } from '../lib/site';

/**
 * Real-time wallet alerts. Instead of polling, providers push each transaction of a followed wallet:
 *  - Solana: one Helius "enhanced" webhook (HELIUS_API_KEY).
 *  - EVM: one Alchemy Address Activity webhook per chain (ALCHEMY_NOTIFY_TOKEN, the dashboard Auth Token).
 * The app creates the webhooks itself and keeps their address lists equal to the followed wallets.
 * Push alerts go out within seconds.
 * Off unless PICOSWAP_TRACKER_ALERTS_ENABLED=true (so local development never registers webhooks).
 */
const env = (name: string) => (process.env[name] || '').trim();
const enabled = () => env('PICOSWAP_TRACKER_ALERTS_ENABLED') === 'true';
const appOrigin = () => swapOrigin();
export const heliusConfigured = () => enabled() && Boolean(env('HELIUS_API_KEY'));
export const alchemyConfigured = () => enabled() && Boolean(env('ALCHEMY_NOTIFY_TOKEN'));

/** Free plan: 5 Alchemy webhooks, one per chain. */
export const ALCHEMY_NETWORKS = [
  { network: 'ETH_MAINNET', chainId: 1, label: 'Ethereum', native: 'ETH' },
  { network: 'BASE_MAINNET', chainId: 8453, label: 'Base', native: 'ETH' },
  { network: 'ARB_MAINNET', chainId: 42161, label: 'Arbitrum', native: 'ETH' },
  { network: 'BNB_MAINNET', chainId: 56, label: 'BNB Chain', native: 'BNB' },
  { network: 'MATIC_MAINNET', chainId: 137, label: 'Polygon', native: 'POL' },
] as const;

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const SOLANA_QUOTES = new Set([SOL_MINT, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB']);
const short = (value: string) => `${value.slice(0, 6)}…${value.slice(-4)}`;
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

/** Shared secret Helius sends back in the Authorization header. */
const heliusAuthHeader = () => createHash('sha256').update(`picoswap-helius:${env('HELIUS_API_KEY')}`).digest('hex');
/** Fingerprint of the auth header the Helius webhook was last given (kept in signing_key, which Helius rows don't
 *  otherwise use), so rotating HELIUS_API_KEY re-syncs the webhook instead of leaving it on the old header. */
const heliusAuthFingerprint = () => createHash('sha256').update(heliusAuthHeader()).digest('hex');

// ---------------------------------------------------------------------------------------------------
// Webhook registry: keep each provider's address list equal to the wallets people follow with alerts on.
// ---------------------------------------------------------------------------------------------------
type WebhookRow = { provider: string; network: string; webhook_id: string; signing_key: string | null; addresses: string[] };

async function webhookRows(): Promise<WebhookRow[]> {
  const db = database();
  if (!db) return [];
  const { rows } = await db.query('SELECT provider, network, webhook_id, signing_key, addresses FROM pico_alert_webhooks');
  return rows.map((row) => ({ ...row, addresses: Array.isArray(row.addresses) ? row.addresses : [] }));
}

async function saveWebhook(provider: string, network: string, webhookId: string, signingKey: string | null, addresses: string[]) {
  await database()?.query(`INSERT INTO pico_alert_webhooks (provider, network, webhook_id, signing_key, addresses, updated_at) VALUES ($1,$2,$3,$4,$5,now())
    ON CONFLICT (provider, network) DO UPDATE SET webhook_id=EXCLUDED.webhook_id, signing_key=COALESCE(EXCLUDED.signing_key, pico_alert_webhooks.signing_key), addresses=EXCLUDED.addresses, updated_at=now()`,
    [provider, network, webhookId, signingKey, JSON.stringify(addresses)]);
}

async function followedWallets() {
  const db = database();
  if (!db) return { solana: [] as string[], evm: [] as string[] };
  const { rows } = await db.query('SELECT DISTINCT wallet FROM pico_tracked_wallets WHERE alerts');
  const wallets = rows.map((row) => String(row.wallet));
  return { solana: wallets.filter(isSolanaAddress).sort(), evm: wallets.filter(isEvmAddress).map((w) => w.toLowerCase()).sort() };
}

async function syncHelius(addresses: string[], row: WebhookRow | undefined) {
  if (!heliusConfigured()) return;
  const key = encodeURIComponent(env('HELIUS_API_KEY'));
  const body = { webhookURL: `${appOrigin()}/api/webhooks/helius`, transactionTypes: ['ANY'], accountAddresses: addresses, webhookType: 'enhanced', authHeader: heliusAuthHeader() };
  const fingerprint = heliusAuthFingerprint();
  const create = async () => {
    const response = await fetch(`https://api.helius.xyz/v0/webhooks?api-key=${key}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Helius create failed (${response.status})`);
    const created = await response.json() as { webhookID?: string };
    if (!created.webhookID) throw new Error('Helius create returned no id');
    await saveWebhook('helius', 'solana', created.webhookID, fingerprint, addresses);
  };
  if (!row) {
    if (addresses.length) await create();
    return;
  }
  if (JSON.stringify(row.addresses) === JSON.stringify(addresses) && row.signing_key === fingerprint) return;
  if (!addresses.length) {
    // Helius needs at least one address: remove the webhook while nobody follows a Solana wallet.
    await fetch(`https://api.helius.xyz/v0/webhooks/${encodeURIComponent(row.webhook_id)}?api-key=${key}`, { method: 'DELETE', signal: AbortSignal.timeout(15_000) });
    await database()?.query("DELETE FROM pico_alert_webhooks WHERE provider='helius'");
    return;
  }
  const response = await fetch(`https://api.helius.xyz/v0/webhooks/${encodeURIComponent(row.webhook_id)}?api-key=${key}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
  // After a key change the saved webhook may belong to the old key's Helius account: create one under the new key.
  if ([401, 403, 404].includes(response.status)) return create();
  if (!response.ok) throw new Error(`Helius update failed (${response.status})`);
  await saveWebhook('helius', 'solana', row.webhook_id, fingerprint, addresses);
}

async function alchemyRequest(path: string, method: string, body: unknown) {
  const response = await fetch(`https://dashboard.alchemy.com/api/${path}`, {
    method, headers: { 'content-type': 'application/json', 'X-Alchemy-Token': env('ALCHEMY_NOTIFY_TOKEN') }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Alchemy ${path} failed (${response.status})`);
  return response.json().catch(() => ({})) as Promise<{ data?: { id?: string; signing_key?: string } }>;
}

async function syncAlchemy(addresses: string[], rows: WebhookRow[]) {
  if (!alchemyConfigured()) return;
  for (const { network } of ALCHEMY_NETWORKS) {
    const row = rows.find((item) => item.provider === 'alchemy' && item.network === network);
    if (!row) {
      if (!addresses.length) continue;
      const created = await alchemyRequest('create-webhook', 'POST', { network, webhook_type: 'ADDRESS_ACTIVITY', webhook_url: `${appOrigin()}/api/webhooks/alchemy`, addresses });
      if (!created.data?.id) throw new Error(`Alchemy ${network} create returned no id`);
      await saveWebhook('alchemy', network, created.data.id, created.data.signing_key ?? null, addresses);
      continue;
    }
    const before = new Set(row.addresses);
    const after = new Set(addresses);
    const add = addresses.filter((a) => !before.has(a));
    const remove = row.addresses.filter((a) => !after.has(a));
    if (!add.length && !remove.length) continue;
    for (let i = 0; i < Math.max(add.length, remove.length); i += 500) {
      await alchemyRequest('update-webhook-addresses', 'PATCH', { webhook_id: row.webhook_id, addresses_to_add: add.slice(i, i + 500), addresses_to_remove: remove.slice(i, i + 500) });
    }
    await saveWebhook('alchemy', network, row.webhook_id, null, addresses);
  }
}

let syncing = false;
/** Make every provider's address list match the followed wallets. Safe to call often. */
export async function syncAlertWebhooks() {
  if (syncing || (!heliusConfigured() && !alchemyConfigured())) return;
  if (!(await tryLock('alert-webhook-sync', 20))) return;
  syncing = true;
  try {
    await ensureDatabaseSchema();
    const [{ solana, evm }, rows] = await Promise.all([followedWallets(), webhookRows()]);
    await syncHelius(solana, rows.find((row) => row.provider === 'helius'));
    await syncAlchemy(evm, rows);
  } catch (error) {
    console.error('Alert webhook sync failed', error instanceof Error ? error.message : 'unknown');
  } finally {
    syncing = false;
  }
}

let syncTimer: ReturnType<typeof setTimeout> | null = null;
/** Debounced sync after follow/unfollow, so a burst of changes costs one provider update. */
export function scheduleAlertWebhookSync(delayMs = 10_000) {
  if (!heliusConfigured() && !alchemyConfigured()) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => { syncTimer = null; void syncAlertWebhooks(); }, delayMs);
  syncTimer.unref?.();
}

// ---------------------------------------------------------------------------------------------------
// Verifying deliveries.
// ---------------------------------------------------------------------------------------------------
export function heliusRequestValid(request: Request) {
  if (!heliusConfigured()) return false;
  const given = Buffer.from(request.headers.get('authorization') || '');
  const expected = Buffer.from(heliusAuthHeader());
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function alchemyRequestValid(rawBody: string, signature: string | null, webhookId: string) {
  if (!alchemyConfigured() || !signature) return false;
  const { rows } = await database()!.query("SELECT signing_key FROM pico_alert_webhooks WHERE provider='alchemy' AND webhook_id=$1", [webhookId]);
  const key = rows[0]?.signing_key;
  if (!key) return false;
  const expected = Buffer.from(createHmac('sha256', key).update(rawBody, 'utf8').digest('hex'));
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// ---------------------------------------------------------------------------------------------------
// Turning provider payloads into trades.
// ---------------------------------------------------------------------------------------------------
type Leg = { token: string; symbol: string; amount: number; quote: boolean };

/** Bought what came in, sold what went out; pure ins/outs are receives/sends. */
function classify(ins: Leg[], outs: Leg[]): { side: WalletTrade['side']; leg: Leg } | null {
  const biggest = (legs: Leg[]) => legs.reduce((a, b) => (b.amount > a.amount ? b : a));
  if (ins.length && outs.length) {
    const bought = ins.filter((leg) => !leg.quote);
    if (bought.length) return { side: 'buy', leg: biggest(bought) };
    const sold = outs.filter((leg) => !leg.quote);
    if (sold.length) return { side: 'sell', leg: biggest(sold) };
    return { side: 'buy', leg: biggest(ins) };
  }
  if (outs.length) return { side: 'send', leg: biggest(outs) };
  if (ins.length) return { side: 'receive', leg: biggest(ins) };
  return null;
}

async function jupiterToken(mint: string): Promise<{ symbol: string; name: string; icon: string | null; usdPrice: number | null }> {
  try {
    const response = await jupiterFetch('background', `tokens/v2/search?query=${encodeURIComponent(mint)}`, { signal: AbortSignal.timeout(6_000) });
    if (!response.ok) throw new Error(`Jupiter ${response.status}`);
    const list = await response.json() as Array<{ id: string; symbol?: string; name?: string; icon?: string; usdPrice?: number }>;
    const token = list.find((item) => item.id === mint) ?? list[0];
    if (token) return { symbol: token.symbol || short(mint), name: token.name || token.symbol || 'Token', icon: token.icon ?? null, usdPrice: typeof token.usdPrice === 'number' ? token.usdPrice : null };
  } catch { /* fall through */ }
  return { symbol: short(mint), name: 'Token', icon: null, usdPrice: null };
}

async function relayUsdPrice(chainId: number, address: string) {
  try {
    const response = await fetch(`https://api.relay.link/currencies/token/price/v2?address=${encodeURIComponent(address)}&chainId=${chainId}`, { signal: AbortSignal.timeout(6_000) });
    const price = Number((await response.json() as { price?: string | number }).price);
    return Number.isFinite(price) && price > 0 ? price : null;
  } catch { return null; }
}

type HeliusTx = {
  signature?: string; timestamp?: number; type?: string;
  tokenTransfers?: Array<{ fromUserAccount?: string; toUserAccount?: string; mint?: string; tokenAmount?: number }>;
  nativeTransfers?: Array<{ fromUserAccount?: string; toUserAccount?: string; amount?: number }>;
};

export async function handleHeliusDelivery(payload: unknown) {
  const txs = (Array.isArray(payload) ? payload : [payload]) as HeliusTx[];
  const { solana } = await followedWallets();
  const watched = new Set(solana);
  for (const tx of txs) {
    if (!tx?.signature) continue;
    const involved = new Set<string>();
    for (const t of tx.tokenTransfers ?? []) for (const w of [t.fromUserAccount, t.toUserAccount]) if (w && watched.has(w)) involved.add(w);
    for (const t of tx.nativeTransfers ?? []) for (const w of [t.fromUserAccount, t.toUserAccount]) if (w && watched.has(w)) involved.add(w);
    for (const wallet of involved) {
      const legs = new Map<string, { ins: number; outs: number }>();
      const add = (mint: string, delta: number) => { const leg = legs.get(mint) ?? { ins: 0, outs: 0 }; if (delta > 0) leg.ins += delta; else leg.outs -= delta; legs.set(mint, leg); };
      for (const t of tx.tokenTransfers ?? []) {
        if (!t.mint || !t.tokenAmount) continue;
        if (t.toUserAccount === wallet) add(t.mint, t.tokenAmount);
        if (t.fromUserAccount === wallet) add(t.mint, -t.tokenAmount);
      }
      for (const t of tx.nativeTransfers ?? []) {
        const sol = (t.amount ?? 0) / 1e9;
        if (sol < 0.005) continue; // fees and rent, not trades
        if (t.toUserAccount === wallet) add(SOL_MINT, sol);
        if (t.fromUserAccount === wallet) add(SOL_MINT, -sol);
      }
      const ins: Leg[] = []; const outs: Leg[] = [];
      for (const [mint, { ins: a, outs: b }] of legs) {
        const net = a - b;
        if (Math.abs(net) <= 0) continue;
        (net > 0 ? ins : outs).push({ token: mint, symbol: mint, amount: Math.abs(net), quote: SOLANA_QUOTES.has(mint) });
      }
      const result = classify(ins, outs);
      if (!result) continue;
      const info = await jupiterToken(result.leg.token);
      await recordRealtimeTrade(wallet, {
        hash: tx.signature, at: new Date((tx.timestamp ?? Date.now() / 1000) * 1000).toISOString(), side: result.side, chain: 'Solana',
        tokenSymbol: result.leg.token === SOL_MINT ? 'SOL' : info.symbol, tokenName: info.name, tokenIcon: info.icon,
        tokenAddress: result.leg.token, amountUsd: info.usdPrice ? info.usdPrice * result.leg.amount : null,
      });
    }
  }
}

type AlchemyActivity = { fromAddress?: string; toAddress?: string; value?: number; asset?: string; category?: string; hash?: string; rawContract?: { address?: string | null } };

export async function handleAlchemyDelivery(payload: { webhookId?: string; createdAt?: string; event?: { network?: string; activity?: AlchemyActivity[] } }) {
  const net = ALCHEMY_NETWORKS.find((item) => item.network === payload.event?.network);
  if (!net) return;
  const { evm } = await followedWallets();
  const watched = new Set(evm);
  const byHash = new Map<string, AlchemyActivity[]>();
  for (const activity of payload.event?.activity ?? []) {
    if (!activity.hash) continue;
    byHash.set(activity.hash, [...(byHash.get(activity.hash) ?? []), activity]);
  }
  for (const [hash, activities] of byHash) {
    const involved = new Set<string>();
    for (const a of activities) for (const w of [a.fromAddress?.toLowerCase(), a.toAddress?.toLowerCase()]) if (w && watched.has(w)) involved.add(w);
    for (const wallet of involved) {
      const ins: Leg[] = []; const outs: Leg[] = [];
      for (const a of activities) {
        if (!a.value || a.category === 'erc721' || a.category === 'erc1155') continue;
        const token = (a.rawContract?.address || '0x0000000000000000000000000000000000000000').toLowerCase();
        const symbol = (a.asset || net.native).toUpperCase();
        const leg = { token, symbol, amount: Number(a.value), quote: QUOTE_SYMBOLS.has(symbol.toUpperCase()) };
        if (a.toAddress?.toLowerCase() === wallet) ins.push(leg);
        if (a.fromAddress?.toLowerCase() === wallet) outs.push(leg);
      }
      const result = classify(ins, outs);
      if (!result) continue;
      const price = await relayUsdPrice(net.chainId, result.leg.token);
      await recordRealtimeTrade(wallet, {
        hash, at: payload.createdAt || new Date().toISOString(), side: result.side, chain: net.label,
        tokenSymbol: result.leg.symbol, tokenName: result.leg.symbol, tokenIcon: null,
        tokenAddress: /^0x0{40}$/.test(result.leg.token) ? null : result.leg.token, amountUsd: price ? price * result.leg.amount : null,
      });
    }
  }
}

// ---------------------------------------------------------------------------------------------------
// Delivering alerts.
// ---------------------------------------------------------------------------------------------------
const VERB: Record<string, string> = { buy: 'bought', sell: 'sold', send: 'sent', receive: 'received' };

/** Webhook chain labels → app chain ids, for the one-tap "Copy this buy" link. */
const COPY_CHAIN_IDS: Record<string, number> = { solana: 792703809, ethereum: 1, base: 8453, arbitrum: 42161, bnb: 56, 'bnb chain': 56, bsc: 56, polygon: 137 };
/** A pre-filled swap for the token a followed wallet just bought (the user still reviews and signs it). */
export function copyBuyUrl(trade: Pick<WalletTrade, 'side' | 'chain' | 'tokenAddress'>) {
  const chainId = COPY_CHAIN_IDS[String(trade.chain || '').toLowerCase()];
  if (trade.side !== 'buy' || !chainId || !trade.tokenAddress) return null;
  return `/swap?chain=${chainId}&token=${encodeURIComponent(trade.tokenAddress)}`;
}

/** Stores the trade (dedupe with retries and the poller) and alerts followers right away by web push. */
async function recordRealtimeTrade(wallet: string, trade: WalletTrade) {
  const db = database();
  if (!db) return;
  const inserted = await db.query('INSERT INTO pico_wallet_events (wallet,tx_hash,occurred_at,payload) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [wallet, trade.hash, new Date(trade.at), JSON.stringify(trade)]);
  if (!inserted.rowCount) return;
  if (!alertWorthy(trade)) return;
  const { rows } = await db.query(`SELECT t.account_address, t.account_namespace, t.label
    FROM pico_tracked_wallets t WHERE t.alerts AND t.wallet=$1 AND t.created_at <= $2`, [wallet, new Date(trade.at)]);
  for (const row of rows) {
    const who = row.label ? `${row.label} (${short(wallet)})` : short(wallet);
    const line = `${who} ${VERB[trade.side] ?? 'traded'} ${trade.tokenSymbol}${trade.amountUsd ? ` worth ${usd.format(trade.amountUsd)}` : ''} on ${trade.chain}.`;
    const copy = copyBuyUrl(trade);
    await pushToAccount({ address: row.account_address, namespace: row.account_namespace }, 'wallet', { title: 'Wallet alert', body: copy ? `${line} Tap to copy the buy.` : line, url: copy ?? '/tracker', tag: `wallet-${trade.hash}` }).catch(() => false);
  }
}

/** Alerts are instant only (push; email was removed 23 Nov 2026, Telegram 4 Dec 2026): clear any digest rows left from before. */
export async function flushAlertDigests() {
  const db = database();
  if (!db) return;
  await db.query('DELETE FROM pico_alert_digest');
}
