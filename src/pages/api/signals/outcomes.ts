import type { APIRoute } from 'astro';
import { createHash, timingSafeEqual } from 'node:crypto';
import { DEXSCREENER_CHAIN_SLUG_TO_ID } from '../../../lib/chain-registry';
import { database, ensureDatabaseSchema } from '../../../server/db';
import { takeRateLimitToken } from '../../../server/rate-limit';
import { clientIp } from '../../../server/client-ip';

const DEXSCREENER_API = 'https://api.dexscreener.com';
const DAY_MS = 86_400_000;
const MAX_BATCHES_PER_SYNC = 12;
const SCORE_BANDS = [
  { label: '0–39', min: 0, max: 39 },
  { label: '40–69', min: 40, max: 69 },
  { label: '70–100', min: 70, max: 100 },
] as const;

type Observation = {
  sample_id: string;
  chain_id: number;
  token_address: string;
  sampled_at: string | Date;
  safety_score: number;
  baseline_price_usd: string | number;
  baseline_liquidity_usd: string | number;
  outcome_7d: unknown;
  outcome_30d: unknown;
};
type DexPair = {
  baseToken?: { address?: string };
  quoteToken?: { address?: string };
  priceUsd?: string;
  priceNative?: string;
  liquidity?: { usd?: number };
};
type Outcome = { observedAt: string; elapsedDays: number; priceChangePct: number; liquidityRetentionPct: number | null };
const MAX_UNAVAILABLE_CHECKS = 8;

let syncedAt = 0;
let pendingSync: Promise<void> | undefined;

function round(value: number, digits = 2) {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return round(sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2);
}

function readOutcome(value: unknown): Outcome | null {
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return null; }
  }
  if (!value || typeof value !== 'object') return null;
  const outcome = value as Partial<Outcome>;
  return typeof outcome.priceChangePct === 'number' && Number.isFinite(outcome.priceChangePct)
    && (outcome.liquidityRetentionPct == null || (typeof outcome.liquidityRetentionPct === 'number' && Number.isFinite(outcome.liquidityRetentionPct)))
    ? outcome as Outcome : null;
}

function isMarketUnavailable(value: unknown) {
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return false; }
  }
  return Boolean(value && typeof value === 'object' && (value as { marketDataUnavailable?: unknown }).marketDataUnavailable === true);
}

async function fetchList<T>(path: string): Promise<T[]> {
  const response = await fetch(`${DEXSCREENER_API}${path}`, { signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new Error(`DEX Screener returned ${response.status}.`);
  const data = await response.json();
  if (!Array.isArray(data)) throw new Error('DEX Screener returned an invalid token response.');
  return data as T[];
}

async function refreshMaturedObservations() {
  const db = database();
  if (!db) return;
  await ensureDatabaseSchema();
  const pending = await db.query<Observation>(`SELECT sample_id,chain_id,token_address,sampled_at,safety_score,
      baseline_price_usd::float8 AS baseline_price_usd,baseline_liquidity_usd::float8 AS baseline_liquidity_usd,
      outcome_7d,outcome_30d
    FROM pico_safety_observations
    WHERE sampled_at <= now() - interval '7 days'
      AND (outcome_7d IS NULL OR (sampled_at <= now() - interval '30 days' AND outcome_30d IS NULL))
    ORDER BY sampled_at ASC LIMIT 360`);
  if (!pending.rows.length) { syncedAt = Date.now(); return; }

  const slugsByChain = new Map<number, string>();
  for (const [slug, chainId] of DEXSCREENER_CHAIN_SLUG_TO_ID) if (!slugsByChain.has(chainId)) slugsByChain.set(chainId, slug);
  const grouped = new Map<number, Observation[]>();
  for (const sample of pending.rows) {
    if (!slugsByChain.has(sample.chain_id)) continue;
    const list = grouped.get(sample.chain_id) || [];
    list.push(sample);
    grouped.set(sample.chain_id, list);
  }
  const batches = [...grouped].flatMap(([chainId, samples]) => {
    const slug = slugsByChain.get(chainId)!;
    return Array.from({ length: Math.ceil(samples.length / 30) }, (_, index) => ({
      slug,
      samples: samples.slice(index * 30, (index + 1) * 30),
    }));
  }).slice(0, MAX_BATCHES_PER_SYNC);

  const now = Date.now();
  await Promise.all(batches.map(async ({ slug, samples }) => {
    const addresses = [...new Set(samples.map((sample) => sample.token_address))];
    let pairs: DexPair[];
    try { pairs = await fetchList<DexPair>(`/tokens/v1/${encodeURIComponent(slug)}/${addresses.map(encodeURIComponent).join(',')}`); }
    catch { return; }
    const marketByAddress = new Map<string, { priceUsd: number; liquidityUsd: number }>();
    for (const sample of samples) {
      const address = sample.token_address.toLowerCase();
      const matchingPairs = pairs.filter((pair) => [pair.baseToken?.address, pair.quoteToken?.address]
        .some((candidate) => String(candidate || '').toLowerCase() === address));
      matchingPairs.sort((a, b) => Number(b.liquidity?.usd || 0) - Number(a.liquidity?.usd || 0));
      const pair = matchingPairs[0];
      if (!pair) continue;
      const isBase = String(pair.baseToken?.address || '').toLowerCase() === address;
      const basePrice = Number(pair.priceUsd);
      const nativePrice = Number(pair.priceNative);
      const priceUsd = isBase ? basePrice : nativePrice > 0 ? basePrice / nativePrice : Number.NaN;
      const liquidityUsd = Number(pair.liquidity?.usd);
      if (Number.isFinite(priceUsd) && priceUsd > 0 && Number.isFinite(liquidityUsd) && liquidityUsd >= 0) {
        marketByAddress.set(address, { priceUsd, liquidityUsd });
      }
    }

    for (const sample of samples) {
      const current = marketByAddress.get(sample.token_address.toLowerCase());
      const sampledAt = sample.sampled_at instanceof Date ? sample.sampled_at.getTime() : Date.parse(sample.sampled_at);
      const elapsedDays = (now - sampledAt) / DAY_MS;
      if (!current) {
        const check7d = sample.outcome_7d == null && elapsedDays >= 7;
        const check30d = sample.outcome_30d == null && elapsedDays >= 30;
        if (check7d || check30d) {
          await db.query(`UPDATE pico_safety_observations SET
            outcome_7d_checks=outcome_7d_checks + CASE WHEN $2 THEN 1 ELSE 0 END,
            outcome_30d_checks=outcome_30d_checks + CASE WHEN $3 THEN 1 ELSE 0 END,
            outcome_7d=CASE WHEN $2 AND outcome_7d_checks + 1 >= $4 THEN jsonb_build_object('marketDataUnavailable',true,'checks',outcome_7d_checks + 1) ELSE outcome_7d END,
            outcome_30d=CASE WHEN $3 AND outcome_30d_checks + 1 >= $4 THEN jsonb_build_object('marketDataUnavailable',true,'checks',outcome_30d_checks + 1) ELSE outcome_30d END
            WHERE sample_id=$1`, [sample.sample_id, check7d, check30d, MAX_UNAVAILABLE_CHECKS]);
        }
        continue;
      }
      const baselinePrice = Number(sample.baseline_price_usd);
      const baselineLiquidity = Number(sample.baseline_liquidity_usd);
      if (!(baselinePrice > 0) || !Number.isFinite(baselinePrice) || !Number.isFinite(baselineLiquidity)) continue;
      const outcome: Outcome = {
        observedAt: new Date(now).toISOString(),
        elapsedDays: round(elapsedDays, 1),
        priceChangePct: round(((current.priceUsd / baselinePrice) - 1) * 100),
        liquidityRetentionPct: baselineLiquidity > 0 ? round((current.liquidityUsd / baselineLiquidity) * 100) : null,
      };
      const outcome7d = sample.outcome_7d == null && elapsedDays >= 7 ? JSON.stringify(outcome) : null;
      const outcome30d = sample.outcome_30d == null && elapsedDays >= 30 ? JSON.stringify(outcome) : null;
      if (outcome7d || outcome30d) {
        await db.query(`UPDATE pico_safety_observations
          SET outcome_7d=COALESCE(outcome_7d,$2::jsonb), outcome_30d=COALESCE(outcome_30d,$3::jsonb)
          WHERE sample_id=$1`, [sample.sample_id, outcome7d, outcome30d]);
      }
    }
  }));
  syncedAt = now;
}

async function syncIfDue(force = false) {
  if (!force && Date.now() - syncedAt < 15 * 60_000) return;
  pendingSync ??= refreshMaturedObservations().finally(() => { pendingSync = undefined; });
  await pendingSync;
}

async function readOutcomeSummary() {
  const db = database();
  if (!db) return { configured: false, updatedAt: null, bands: [] };
  await ensureDatabaseSchema();
  const result = await db.query<Observation>(`SELECT safety_score,outcome_7d,outcome_30d
    FROM pico_safety_observations WHERE outcome_7d IS NOT NULL OR outcome_30d IS NOT NULL`);
  const bands = SCORE_BANDS.map((band) => {
    const rows = result.rows.filter((row) => Number(row.safety_score) >= band.min && Number(row.safety_score) <= band.max);
    const outcomes7d = rows.map((row) => readOutcome(row.outcome_7d)).filter((value): value is Outcome => value !== null);
    const outcomes30d = rows.map((row) => readOutcome(row.outcome_30d)).filter((value): value is Outcome => value !== null);
    const summary = (outcomes: Outcome[], unavailableSamples: number) => ({
      samples: outcomes.length,
      unavailableSamples,
      medianPriceChangePct: median(outcomes.map((outcome) => outcome.priceChangePct)),
      medianLiquidityRetentionPct: median(outcomes.map((outcome) => outcome.liquidityRetentionPct).filter((value): value is number => value !== null)),
      medianObservedDays: median(outcomes.map((outcome) => outcome.elapsedDays)),
    });
    return {
      label: band.label,
      samples7d: summary(outcomes7d, rows.filter((row) => Number(row.safety_score) >= band.min && Number(row.safety_score) <= band.max && isMarketUnavailable(row.outcome_7d)).length),
      samples30d: summary(outcomes30d, rows.filter((row) => Number(row.safety_score) >= band.min && Number(row.safety_score) <= band.max && isMarketUnavailable(row.outcome_30d)).length),
    };
  });
  return {
    configured: true,
    updatedAt: new Date().toISOString(),
    bands,
    methodology: 'Tokens are sampled when checked in PicoSafety, then compared with later DEX Screener market observations. Buckets are descriptive and do not prove that the score predicts returns or safety.',
  };
}

export const GET: APIRoute = async ({ request, clientAddress }) => {
  const { retryAfterSeconds } = takeRateLimitToken('picosafety-outcomes', clientIp(request, clientAddress), {
    globalCapacity: 10, globalPerSecond: 0.1, clientCapacity: 2, clientPerSecond: 0.02,
  });
  if (retryAfterSeconds) return Response.json({ error: 'PicoSafety outcomes are busy. Try again shortly.' }, { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } });
  try {
    await syncIfDue();
    return Response.json(await readOutcomeSummary(), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[PicoSafety] Could not load outcome evidence:', error instanceof Error ? error.message : 'unknown');
    return Response.json({ error: 'PicoSafety outcome evidence is temporarily unavailable.' }, { status: 503 });
  }
};

export const POST: APIRoute = async ({ request }) => {
  const secret = (process.env.CRON_SECRET || import.meta.env.CRON_SECRET || '').trim();
  const authorization = request.headers.get('authorization') || '';
  const digest = (value: string) => createHash('sha256').update(value).digest();
  if (!secret || !timingSafeEqual(digest(authorization), digest(`Bearer ${secret}`))) return Response.json({ error: 'Scheduled outcome sync is unauthorized.' }, { status: 401 });
  try {
    await syncIfDue(true);
    return Response.json({ ok: true, ...(await readOutcomeSummary()) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[PicoSafety] Scheduled outcome sync failed:', error instanceof Error ? error.message : 'unknown');
    return Response.json({ error: 'PicoSafety outcome sync failed.' }, { status: 503 });
  }
};
