import type { APIRoute } from 'astro';
import { PublicKey } from '@solana/web3.js';
import { DEXSCREENER_CHAIN_SLUG_TO_ID, EVM_CHAIN_CONFIG_BY_ID, RELAY_SOLANA_CHAIN_ID } from '../../lib/chain-registry';
import { takeRateLimitToken } from '../../server/rate-limit';
import { cacheGet, cacheSet, sharedRateLimit, tryLock } from '../../server/redis';
import { calculateSafetyScore, holderConcentration, type LiquidityEvidence, type SafetyFactor } from '../../lib/safety-score';
import { loadSolanaEvidence } from '../../server/solana-evidence';
import { loadOrganicScore } from '../../server/jupiter-organic';
import { loadEvmEvidence } from '../../server/evm-evidence';
import { database, ensureDatabaseSchema } from '../../server/db';
import { getGoPlusAuthorization, resetGoPlusAuthorization } from '../../server/goplus-auth';
import { geckoTokenPools } from '../../server/gecko';
import { geckoNetwork } from '../../lib/gecko-networks';
import { clientIp } from '../../server/client-ip';
import { sessionAccount } from '../../server/session';
import { LIMITS, limitMessage } from '../../lib/limits';
import { smallTokenImage } from '../../lib/small-token-image';

const cache = new Map<string, { savedAt: number; expiresAt: number; value: unknown }>();
const inFlight = new Map<string, Promise<unknown>>();
const slugsByChainId = new Map<number, string>();
for (const [slug, id] of DEXSCREENER_CHAIN_SLUG_TO_ID) if (!slugsByChainId.has(id)) slugsByChainId.set(id, slug);

type Risk = { label: string; severity: 'high' | 'medium' | 'info' };
type Fact = { label: string; value: string };
/** How many checks had an answer and how many raised nothing: the token-contract checks (honeypot, taxes, mint/freeze
 *  authority, blacklist…) plus holder concentration. Organic-activity heuristics are not counted. */
export type CheckTally = { run: number; passed: number };
type SecurityResult = { risks: Risk[]; facts: Fact[]; score: number | null; coverage: number; confidence: 'high' | 'partial' | 'low' | 'unavailable'; factors: SafetyFactor[]; capReason: string | null; checks: CheckTally };

function safeAddress(value: string, chainId: number) {
  if (chainId === RELAY_SOLANA_CHAIN_ID) {
    try { return new PublicKey(value).toBase58() === value; } catch { return false; }
  }
  return /^0x[a-f\d]{40}$/i.test(value);
}

const evmChecks = [
  'is_open_source', 'is_proxy', 'is_mintable', 'can_take_back_ownership', 'owner_change_balance', 'hidden_owner',
  'selfdestruct', 'external_call', 'gas_abuse', 'is_in_dex', 'cannot_buy', 'cannot_sell_all', 'slippage_modifiable',
  'is_honeypot', 'transfer_pausable', 'is_blacklisted', 'is_whitelisted', 'is_anti_whale', 'anti_whale_modifiable',
  'trading_cooldown', 'personal_slippage_modifiable', 'is_airdrop_scam', 'buy_tax', 'sell_tax', 'transfer_tax',
  'owner_percent', 'top10_holder_rate',
];
const solanaChecks = [
  'mintable', 'freezable', 'metadata_mutable', 'closable', 'balance_mutable_authority', 'default_account_state',
  'default_account_state_upgradable', 'non_transferable', 'transfer_fee', 'transfer_fee_upgradable', 'transfer_hook',
  'transfer_hook_upgradable',
];
const riskFields: Array<[string, string, Risk['severity']]> = [
  ['is_honeypot', 'Honeypot risk reported', 'high'], ['cannot_buy', 'Token may not be purchasable', 'high'],
  ['cannot_sell_all', 'Some holders may be unable to sell all tokens', 'high'], ['is_airdrop_scam', 'Airdrop scam indicator reported', 'high'],
  ['owner_change_balance', 'Owner can change token balances', 'high'], ['hidden_owner', 'Hidden owner detected', 'high'],
  ['can_take_back_ownership', 'Ownership may be reclaimed', 'high'], ['is_blacklisted', 'Blacklist controls detected', 'high'],
  ['rug_pull', 'Rug-pull indicator reported', 'high'],
  ['is_mintable', 'Supply can be increased by minting', 'medium'], ['mintable', 'Mint authority is active', 'medium'],
  ['freezable', 'Freeze authority is active', 'medium'], ['transfer_pausable', 'Transfers may be paused', 'medium'],
  ['slippage_modifiable', 'Token tax can be changed', 'medium'], ['personal_slippage_modifiable', 'Tax may vary by wallet', 'medium'],
  ['is_proxy', 'Contract uses an upgradeable proxy', 'medium'],
  ['metadata_mutable', 'Token metadata can be changed', 'medium'], ['non_transferable', 'Token is non-transferable', 'high'],
  ['closable', 'Token program may be closed by its authority', 'high'], ['balance_mutable_authority', 'Authority may change holder token balances', 'high'],
  ['default_account_state_upgradable', 'Default account state can be changed', 'medium'],
  ['transfer_fee_upgradable', 'Transfer fee settings can be changed', 'medium'], ['transfer_hook_upgradable', 'Transfer hook can be changed', 'medium'],
  ['is_anti_whale', 'Anti-whale limits are present', 'info'],
  ['anti_whale_modifiable', 'Anti-whale limits can be changed', 'medium'], ['trading_cooldown', 'Trading cooldown is reported', 'info'],
  ['selfdestruct', 'Contract can self-destruct', 'high'], ['external_call', 'Contract can call external contracts', 'info'],
  ['gas_abuse', 'Gas abuse indicator reported', 'high'],
];

function asFlag(value: unknown): boolean | null {
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if ('status' in record) return asFlag(record.status);
    if ('value' in record) return asFlag(record.value);
  }
  if (value === true || value === 1 || value === '1' || value === 'true') return true;
  if (value === false || value === 0 || value === '0' || value === 'false') return false;
  return null;
}

function percentValue(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return null;
  return number <= 1 ? number * 100 : number <= 100 ? number : null;
}

function finiteOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function securityRisks(data: Record<string, unknown>, solana: boolean, market: { liquidityUsd: number | null; volume24hUsd: number | null; pairCreatedAt: number | null; buys24h: number | null; sells24h: number | null }, liquidityEvidence: LiquidityEvidence | null = null): SecurityResult {
  const checkKeys = solana ? solanaChecks : evmChecks;
  const checkKeySet = new Set(checkKeys);
  const scored = calculateSafetyScore(data, solana, market, liquidityEvidence);
  const risks: Risk[] = [];
  // Contract checks that raised a high or medium risk (for the "N/N checks passed" tally).
  const failedChecks = new Set<string>();
  const trustedToken = solana && asFlag(data.trusted_token) === true;
  for (const [key, label, severity] of riskFields) {
    if (!checkKeySet.has(key) || asFlag(data[key]) !== true) continue;
    const expectedTrustedControl = trustedToken && ['mintable', 'freezable', 'metadata_mutable'].includes(key);
    risks.push({ label: expectedTrustedControl ? `${label} (trusted-list token)` : label, severity: expectedTrustedControl ? 'info' : severity });
    if (!expectedTrustedControl && severity !== 'info') failedChecks.add(key);
  }
  if (solana && String(data.default_account_state) === '2') {
    risks.push({ label: 'New token accounts are set to frozen', severity: 'high' });
    failedChecks.add('default_account_state');
  }
  if (solana) {
    for (const key of ['mintable', 'freezable', 'metadata_mutable']) {
      const control = data[key] && typeof data[key] === 'object' ? data[key] as Record<string, unknown> : null;
      const authorities = Array.isArray(control?.authority) ? control.authority : Array.isArray(control?.metadata_upgrade_authority) ? control.metadata_upgrade_authority : [];
      if (authorities.some((authority: any) => asFlag(authority?.malicious_address) === true)) {
        risks.push({ label: `${key === 'mintable' ? 'Mint' : key === 'freezable' ? 'Freeze' : 'Metadata'} authority is tagged as malicious`, severity: 'high' });
        failedChecks.add(key);
      }
    }
    const hook = data.transfer_hook && typeof data.transfer_hook === 'object' ? data.transfer_hook as Record<string, unknown> : null;
    if (hook && Object.keys(hook).length && asFlag(hook.malicious_address) === true) {
      risks.push({ label: 'Transfer hook authority is tagged as malicious', severity: 'high' });
      failedChecks.add('transfer_hook');
    }
  }
  if (checkKeySet.has('is_open_source') && asFlag(data.is_open_source) === false) {
    risks.push({ label: 'Contract source is not verified', severity: 'medium' });
    failedChecks.add('is_open_source');
  }
  const fakeToken = data.fake_token && typeof data.fake_token === 'object' ? data.fake_token as Record<string, unknown> : null;
  if (fakeToken && asFlag(fakeToken.value) === true && !risks.some((risk) => risk.label.startsWith('Possible counterfeit'))) {
    risks.push({ label: 'Possible counterfeit of a known token', severity: 'high' });
  }
  for (const key of ['buy_tax', 'sell_tax', 'transfer_tax']) {
    const n = Number(data[key]);
    if (data[key] === null || data[key] === undefined || data[key] === '' || !Number.isFinite(n) || n < 0.05) continue;
    const severity: Risk['severity'] = n >= 0.1 ? 'high' : 'medium';
    risks.push({ label: `${key === 'buy_tax' ? 'Buy' : key === 'sell_tax' ? 'Sell' : 'Transfer'} tax reported at ${(n * 100).toFixed(1)}%`, severity });
    failedChecks.add(key);
  }
  // The same wallets-only share the score uses (pools, lockers, exchanges and stale lists left out), so the flag, the
  // tally and the score always agree.
  const share = holderConcentration(data, solana).percent;
  const concentrated = share === null ? Number.NaN : share / 100;
  if (Number.isFinite(concentrated) && concentrated >= 0.6) {
    risks.push({ label: `High token concentration reported (${(concentrated * 100).toFixed(1)}%)`, severity: 'high' });
  } else if (Number.isFinite(concentrated) && concentrated > 0.2) {
    risks.push({ label: `Elevated token concentration reported (${(concentrated * 100).toFixed(1)}%)`, severity: 'medium' });
  }

  const facts: Fact[] = [];
  const addFact = (label: string, value: unknown) => {
    if (value === null || value === undefined || value === '') return;
    facts.push({ label, value: String(value) });
  };
  addFact('Token name', data.token_name || data.name);
  addFact('Token symbol', data.token_symbol || data.symbol);
  if (!solana || data.is_open_source !== undefined) addFact('Verified source', asFlag(data.is_open_source) === null ? 'Unknown' : asFlag(data.is_open_source) ? 'Yes' : 'No');
  addFact('Proxy contract', asFlag(data.is_proxy) === null ? undefined : asFlag(data.is_proxy) ? 'Yes' : 'No');
  addFact('Buy tax', data.buy_tax !== null && data.buy_tax !== undefined && data.buy_tax !== '' && Number.isFinite(Number(data.buy_tax)) ? `${(Number(data.buy_tax) * 100).toFixed(2)}%` : undefined);
  addFact('Sell tax', data.sell_tax !== null && data.sell_tax !== undefined && data.sell_tax !== '' && Number.isFinite(Number(data.sell_tax)) ? `${(Number(data.sell_tax) * 100).toFixed(2)}%` : undefined);
  addFact('Holder count', data.holder_count);
  addFact('Decimals', data.decimals);
  addFact('Mint authority', asFlag(data.mintable ?? data.is_mintable) === null ? 'Unknown' : asFlag(data.mintable ?? data.is_mintable) ? 'Present' : 'Disabled');
  addFact('Freeze authority', asFlag(data.freezable) === null ? undefined : asFlag(data.freezable) ? 'Present' : 'Disabled');
  addFact('Metadata mutable', asFlag(data.metadata_mutable) === null ? undefined : asFlag(data.metadata_mutable) ? 'Yes' : 'No');
  addFact('Token closable', asFlag(data.closable) === null ? undefined : asFlag(data.closable) ? 'Yes' : 'No');
  addFact('Transferable', asFlag(data.non_transferable) === null ? undefined : asFlag(data.non_transferable) ? 'No' : 'Yes');
  const transferFee = data.transfer_fee && typeof data.transfer_fee === 'object' ? data.transfer_fee as Record<string, any> : null;
  const feeRate = Number(transferFee?.current_fee_rate?.fee_rate ?? transferFee?.fee_rate);
  addFact('Transfer fee', Number.isFinite(feeRate) ? `${(feeRate / 100).toFixed(2)}%` : undefined);
  addFact('Top 10 holder share', share === null ? undefined : `${share.toFixed(1)}%`);
  const ownerShare = Number(data.owner_percent ?? data.creator_percent);
  addFact('Largest owner share', Number.isFinite(ownerShare) ? `${(ownerShare <= 1 ? ownerShare * 100 : ownerShare).toFixed(1)}%` : undefined);
  if (data.trusted_token !== undefined && data.trusted_token !== null) addFact('GoPlus trusted list', asFlag(data.trusted_token) ? 'Listed' : 'Not listed');
  if (data.trust_list !== undefined && data.trust_list !== null) addFact('GoPlus trusted list', asFlag(data.trust_list) ? 'Listed' : 'Not listed');
  const lpHolders = Array.isArray(data.lp_holders) ? data.lp_holders as Array<Record<string, unknown>> : [];
  if (lpHolders.length) {
    const lockedShare = lpHolders.filter((holder) => asFlag(holder.is_locked) === true)
      .reduce((total, holder) => total + (percentValue(holder.percent) ?? 0), 0);
    addFact('Reported LP holder share locked', `${Math.min(100, lockedShare).toFixed(1)}%`);
  }
  if (!lpHolders.length && liquidityEvidence) {
    addFact('Liquidity', liquidityEvidence.kind === 'burned' ? `${liquidityEvidence.burnedPercent.toFixed(1)}% LP burned (${liquidityEvidence.venue})`
      : liquidityEvidence.kind === 'bonding-curve' ? `In ${liquidityEvidence.venue}`
      : `${liquidityEvidence.venue} positions`);
  }
  const dex = Array.isArray(data.dex) ? data.dex as Array<Record<string, unknown>> : [];
  if (dex.length) {
    const liquidity = dex.reduce((total, pool) => total + (Number(pool.liquidity) || 0), 0);
    addFact('Tracked pool liquidity', liquidity ? `$${liquidity.toLocaleString('en-US', { maximumFractionDigits: 0 })}` : `${dex.length} tracked pool${dex.length === 1 ? '' : 's'}`);
  }
  const extraRisk = [data.other_potential_risks, data.note].filter((value) => typeof value === 'string' && value.trim()).map(String);
  for (const detail of extraRisk) risks.push({ label: detail.slice(0, 240), severity: 'info' });

  // The tally covers the contract checks that came back with an answer, plus holder concentration (one check: passed at
  // a top-10 share of 20% or less, failed when the card shows the concentration flag), so the "N/N checks passed" line
  // always agrees with the flags beside it. Owner share and DEX listing stay facts, not checks.
  const answered = checkKeys.filter((key) => {
    if (key === 'top10_holder_rate' || key === 'owner_percent' || key === 'is_in_dex') return false;
    const value = data[key];
    if (value === null || value === undefined || value === '') return false;
    return typeof value !== 'object' || Object.keys(value as object).length > 0;
  });
  const holderCheck = Number.isFinite(concentrated) ? (concentrated > 0.2 ? 0 : 1) : null;
  const checks: CheckTally = {
    run: answered.length + (holderCheck === null ? 0 : 1),
    passed: answered.filter((key) => !failedChecks.has(key)).length + (holderCheck ?? 0),
  };

  return { risks, facts, score: scored.score, coverage: scored.coverage, confidence: scored.confidence, factors: scored.factors, capReason: scored.capReason, checks };
}

let chainSupportCache: { expiresAt: number; ids: Set<number> } | null = null;
let chainSupportPromise: Promise<Set<number>> | null = null;
async function getGoPlusChainIds() {
  if (chainSupportCache && chainSupportCache.expiresAt > Date.now()) return chainSupportCache.ids;
  if (!chainSupportPromise) {
    chainSupportPromise = (async () => {
      const headers: Record<string, string> = { accept: 'application/json' };
      const authorization = await getGoPlusAuthorization().catch(() => null);
      if (authorization) headers.Authorization = authorization;
      const response = await fetch('https://api.gopluslabs.io/api/v1/supported_chains?name=token_security', { headers, signal: AbortSignal.timeout(8_000) });
      if (!response.ok) throw new Error(`GoPlus chain list returned ${response.status}`);
      const body = await response.json() as { code?: number; result?: Array<{ id?: string | number }> };
      if (Number(body.code) !== 1 || !Array.isArray(body.result)) throw new Error('GoPlus chain list response was invalid.');
      const ids = new Set(body.result.map((item) => Number(item.id)).filter(Number.isInteger));
      chainSupportCache = { expiresAt: Date.now() + 6 * 60 * 60_000, ids };
      return ids;
    })().finally(() => { chainSupportPromise = null; });
  }
  return chainSupportPromise;
}

async function getGoPlusJson(url: string) {
  const authorization = await getGoPlusAuthorization().catch(() => null);
  const body = await fetchGoPlus(url, authorization);
  // Auth codes 4011/4012: drop the token and retry anonymously so a credential problem degrades, not blanks, checks.
  if (authorization && [4011, 4012].includes(Number(body?.code))) {
    resetGoPlusAuthorization();
    return fetchGoPlus(url, null);
  }
  return body;
}

/**
 * Every GoPlus request (page, badges, bot, cards, alert cron) shares one per-minute budget across all servers, and a
 * throttle reply (4029 / 429) pauses every caller until the next minute instead of each one retrying on its own.
 * Over budget or paused, the scan reports "throttled" and is retried a little later (cached as unavailable for 30 s).
 */
const GOPLUS_PER_MIN = Number(process.env.GOPLUS_CALLS_PER_MIN) || 28;
const THROTTLED = { code: 4029, message: 'throttled' };
async function goPlusPaused() { return Number(await cacheGet<number>('goplus:cooldown').catch(() => null)) > Date.now(); }
async function pauseGoPlus() {
  const until = (Math.floor(Date.now() / 60_000) + 1) * 60_000 + 2_000;
  await cacheSet('goplus:cooldown', until, Math.ceil((until - Date.now()) / 1000)).catch(() => undefined);
}
async function fetchGoPlus(url: string, authorization: string | null) {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (authorization) headers.Authorization = authorization;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (await goPlusPaused()) return THROTTLED;
    if (await sharedRateLimit('goplus-calls', 'all', GOPLUS_PER_MIN, 60)) return THROTTLED;
    const response = await fetch(url, { signal: AbortSignal.timeout(8_000), headers });
    if (!response.ok && response.status !== 429) throw new Error(`GoPlus returned ${response.status}`);
    const body = response.ok ? await response.json() as any : null;
    if (body && Number(body.code) !== 4029) return body;
    await pauseGoPlus();
    // One more try only when the pause ends within a few seconds.
    const wait = Number(await cacheGet<number>('goplus:cooldown').catch(() => 0)) - Date.now();
    if (attempt > 0 || wait > 3_000) return THROTTLED;
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, wait)));
  }
  return THROTTLED;
}

/** A token's pools from GeckoTerminal as DEX Screener-style pairs (fields the safety signal reads). Null when busy. */
async function geckoPairsFor(slug: string, address: string): Promise<any[] | null> {
  const network = geckoNetwork(slug);
  const pools = network ? await geckoTokenPools(network, address).catch(() => null) : null;
  if (!pools) return null;
  return pools.map((pool) => ({
    chainId: slug, dexId: '', pairAddress: pool.address, url: `https://www.geckoterminal.com/${pool.network}/pools/${pool.address}`,
    baseToken: { address: pool.baseToken.address, name: pool.baseToken.name, symbol: pool.baseToken.symbol },
    quoteToken: { address: pool.quoteTokenAddress },
    priceUsd: pool.priceUsd > 0 ? String(pool.priceUsd) : undefined,
    liquidity: { usd: pool.liquidityUsd }, volume: { h24: pool.volume24hUsd },
    txns: { h24: { buys: pool.buys24h, sells: pool.sells24h } }, priceChange: { h24: pool.change.h24 },
    marketCap: pool.marketCapUsd || undefined, fdv: pool.fdvUsd || undefined, pairCreatedAt: pool.createdAt ?? undefined,
    info: pool.baseToken.imageUrl ? { imageUrl: pool.baseToken.imageUrl } : undefined,
  }));
}

async function getJson(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(8_000), headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`Provider returned ${response.status}`);
  return response.json() as Promise<any>;
}

async function loadSignal(chainId: number, address: string) {
  const slug = slugsByChainId.get(chainId);
  const marketPromise = slug
    ? getJson(`https://api.dexscreener.com/token-pairs/v1/${encodeURIComponent(slug)}/${encodeURIComponent(address)}`)
        // DEX Screener refused or timed out: the token's pools from GeckoTerminal, in the same shape.
        .catch((error) => geckoPairsFor(slug, address).then((pairs) => { if (!pairs) throw error; return pairs; }))
        .then((pairs: any[]) => {
          if (!Array.isArray(pairs) || !pairs.length) return null;
          const target = address.toLowerCase();
          const matchingPairs = pairs.filter((pair) => [pair?.baseToken?.address, pair?.quoteToken?.address].some((candidate) => String(candidate || '').toLowerCase() === target));
          matchingPairs.sort((a, b) => Number(b?.liquidity?.usd || 0) - Number(a?.liquidity?.usd || 0));
          const sumReported = (values: unknown[]) => {
            const present = values.map(finiteOrNull).filter((value): value is number => value !== null && value >= 0);
            return present.length ? present.reduce((sum, value) => sum + value, 0) : null;
          };
          const createdAt = matchingPairs.map((pair) => Number(pair.pairCreatedAt)).filter((value) => Number.isFinite(value) && value > 0);
          return {
            pair: matchingPairs[0] || null,
            pairCount: matchingPairs.length,
            aggregateLiquidityUsd: sumReported(matchingPairs.map((pair) => pair.liquidity?.usd)),
            aggregateVolume24hUsd: sumReported(matchingPairs.map((pair) => pair.volume?.h24)),
            oldestPairCreatedAt: createdAt.length ? Math.min(...createdAt) : null,
            buys24h: sumReported(matchingPairs.map((pair) => pair.txns?.h24?.buys)),
            sells24h: sumReported(matchingPairs.map((pair) => pair.txns?.h24?.sells)),
            pools: matchingPairs
              .filter((pair) => typeof pair?.pairAddress === 'string')
              .map((pair) => ({ dexId: String(pair.dexId || ''), pairAddress: String(pair.pairAddress), liquidityUsd: finiteOrNull(pair.liquidity?.usd) })),
          };
        })
        .catch(() => null)
    : Promise.resolve(null);

  const securityPromise = (async () => {
    if (chainId !== RELAY_SOLANA_CHAIN_ID && !(await getGoPlusChainIds()).has(chainId)) {
      // GoPlus doesn't cover this chain: run PicoSwap's own on-chain checks instead.
      const marketResult = await marketPromise;
      const own = await loadEvmEvidence(chainId, address, marketResult?.pools ?? []).catch(() => null);
      if (own) {
        const result = securityRisks(own.data, false, {
          liquidityUsd: marketResult?.aggregateLiquidityUsd ?? null,
          volume24hUsd: marketResult?.aggregateVolume24hUsd ?? null,
          pairCreatedAt: marketResult?.oldestPairCreatedAt ?? null,
          buys24h: marketResult?.buys24h ?? null,
          sells24h: marketResult?.sells24h ?? null,
        }, own.liquidityVenue ? { kind: 'positions', venue: own.liquidityVenue } : null);
        // Our own checks only publish a score once most of the evidence is verified; below that the
        // report still lists every check, but a half-evidence number would read as risk that isn't there.
        const enoughEvidence = result.coverage >= 60;
        return {
          status: 'available' as const, ...result,
          score: enoughEvidence ? result.score : null,
          confidence: enoughEvidence ? result.confidence : 'unavailable' as const,
          source: own.sources,
        };
      }
      return { status: 'not-covered' as const, score: null, coverage: 0, confidence: 'unavailable' as const, source: [] as string[], risks: [] as Risk[], facts: [] as Fact[], factors: [] as SafetyFactor[], capReason: null, checks: { run: 0, passed: 0 } };
    }
    const securityUrl = chainId === RELAY_SOLANA_CHAIN_ID
      ? `https://api.gopluslabs.io/api/v1/solana/token_security?contract_addresses=${encodeURIComponent(address)}`
      : `https://api.gopluslabs.io/api/v1/token_security/${chainId}?contract_addresses=${encodeURIComponent(address)}`;
    const body = await getGoPlusJson(securityUrl);
    const code = Number(body?.code);
    const entry = body?.result?.[address] || body?.result?.[address.toLowerCase()] || Object.values(body?.result || {})[0];
    if (code !== 1 || !entry || typeof entry !== 'object') return { status: 'unavailable' as const, score: null, coverage: 0, confidence: 'unavailable' as const, source: [] as string[], risks: [] as Risk[], facts: [] as Fact[], factors: [] as SafetyFactor[], capReason: null, checks: { run: 0, passed: 0 } };
    const marketResult = await marketPromise;
    const solana = chainId === RELAY_SOLANA_CHAIN_ID;
    let data = entry as Record<string, unknown>;
    let liquidityEvidence: LiquidityEvidence | null = null;
    const sources = ['GoPlus Token Security'];
    if (solana) {
      // Read holders and LP on-chain. The on-chain holder share always wins: it excludes pools, bonding curves
      // and other program-held accounts the same way for every launchpad, which provider holder lists do not.
      const evidence = await loadSolanaEvidence(address, marketResult?.pools ?? []);
      if (evidence.topTenPercent !== null) {
        data = { ...data, top10_holder_rate: evidence.topTenPercent / 100, top_10_holder_rate: undefined, top10_source: 'onchain' };
      }
      liquidityEvidence = evidence.liquidity;
      if (evidence.topTenPercent !== null || evidence.liquidity) sources.push('Solana on-chain data');
    } else {
      // Fill only what GoPlus left out (sellability, taxes, a usable holder list) with PicoSwap's own checks.
      // GoPlus's answers always win; nothing extra runs when its report is complete.
      const missing = (key: string) => data[key] === undefined || data[key] === null || data[key] === '';
      const gapKeys = ['is_honeypot', 'cannot_sell_all', 'cannot_buy', 'buy_tax', 'sell_tax',
        'is_mintable', 'transfer_pausable', 'owner_change_balance', 'is_blacklisted', 'is_open_source'].filter(missing);
      const holderList = Array.isArray(data.holders) ? data.holders as Array<Record<string, unknown>> : [];
      const holderCount = Number(data.holder_count);
      const holdersComplete = Number.isFinite(holderCount) && holderCount > 0 && holderCount <= holderList.length;
      // A handful of holders on a token that clearly trades is a list from before launch (GoPlus can lag on new
      // chains): read the holders on-chain instead, and if that fails, treat the holder share as unknown.
      const trading = (marketResult?.aggregateVolume24hUsd ?? 0) >= 5_000 || (marketResult?.aggregateLiquidityUsd ?? 0) >= 10_000;
      const holdersStale = trading && Number.isFinite(holderCount) && holderCount > 0 && holderCount < 10;
      const holdersMissing = holdersStale || (holderList.length < 10 && !holdersComplete) || holderList.some((holder) => holder.is_contract === undefined || holder.is_contract === null);
      let holdersReplaced = false;
      if (gapKeys.length || holdersMissing) {
        const own = await loadEvmEvidence(chainId, address, marketResult?.pools ?? []).catch(() => null);
        if (own) {
          const filled: Record<string, unknown> = {};
          for (const key of gapKeys) if (own.data[key] !== undefined) filled[key] = own.data[key];
          const ownHolders = Array.isArray(own.data.holders) ? own.data.holders as unknown[] : [];
          const ownCount = Number(own.data.holder_count);
          if (holdersMissing && (ownHolders.length >= 10 || (ownCount > 0 && ownCount <= ownHolders.length))) {
            filled.holders = ownHolders;
            if (Number.isFinite(ownCount)) filled.holder_count = String(ownCount);
            holdersReplaced = true;
          }
          if (Object.keys(filled).length) {
            data = { ...data, ...filled };
            sources.push('PicoSwap on-chain checks');
          }
          if (own.liquidityVenue) liquidityEvidence = { kind: 'positions', venue: own.liquidityVenue };
        }
      }
      if (holdersStale && !holdersReplaced) data = { ...data, holders: [], holder_count: undefined, holders_stale: true };
    }
    const organic = solana ? await loadOrganicScore(address) : null;
    if (organic) sources.push('Jupiter Organic Score');
    const result = securityRisks(data, solana, {
      liquidityUsd: marketResult?.aggregateLiquidityUsd ?? null,
      volume24hUsd: marketResult?.aggregateVolume24hUsd ?? null,
      pairCreatedAt: marketResult?.oldestPairCreatedAt ?? null,
      buys24h: marketResult?.buys24h ?? null,
      sells24h: marketResult?.sells24h ?? null,
    }, liquidityEvidence);
    if (organic) {
      // Shown as evidence and a warning only; it does not change the score formula.
      result.facts.push({ label: 'Organic activity (Jupiter)', value: `${organic.score}/100 (${organic.label || 'unrated'})` });
      if (organic.score < 30) result.risks.push({ label: `Mostly non-organic trading activity (Jupiter Organic Score ${organic.score}/100)`, severity: 'medium' });
    }
    return { status: 'available' as const, ...result, source: sources };
  })().catch(() => ({ status: 'unavailable' as const, score: null, coverage: 0, confidence: 'unavailable' as const, source: [] as string[], risks: [] as Risk[], facts: [] as Fact[], factors: [] as SafetyFactor[], capReason: null, checks: { run: 0, passed: 0 } }));

  const [pairResult, security] = await Promise.all([marketPromise, securityPromise]);
  const pair = pairResult?.pair;
  const tokenIsBase = String(pair?.baseToken?.address || '').toLowerCase() === address.toLowerCase();
  const marketToken = pair ? tokenIsBase ? pair.baseToken : pair.quoteToken : null;
  const pairPriceUsd = Number(pair?.priceUsd);
  const pairPriceNative = Number(pair?.priceNative);
  const tokenPriceUsd = tokenIsBase ? pairPriceUsd : pairPriceNative > 0 ? pairPriceUsd / pairPriceNative : Number.NaN;
  const market = pair ? {
    name: marketToken?.name || marketToken?.symbol || 'Token',
    symbol: marketToken?.symbol || '',
    logoUrl: typeof pair.info?.imageUrl === 'string' ? smallTokenImage(pair.info.imageUrl) : null,
    priceUsd: Number.isFinite(tokenPriceUsd) && tokenPriceUsd > 0 ? tokenPriceUsd : null,
    marketCapUsd: Number(pair.marketCap ?? pair.fdv) || null,
    liquidityUsd: finiteOrNull(pair.liquidity?.usd),
    volume24hUsd: finiteOrNull(pair.volume?.h24),
    buys24h: finiteOrNull(pair.txns?.h24?.buys),
    sells24h: finiteOrNull(pair.txns?.h24?.sells),
    priceChange24h: finiteOrNull(pair.priceChange?.h24),
    dex: pair.dexId || 'Unknown DEX',
    pairCount: pairResult?.pairCount || 0,
    pairCreatedAt: Number(pair.pairCreatedAt) || null,
    // Token pages are written by token creators: only plain https links are passed on (review X11, 26 Nov).
    socials: (pair.info?.socials || []).slice(0, 5).map((item: any) => ({ type: String(item.type || ''), url: httpsUrl(item.url) })).filter((item: any) => item.url),
    websites: (pair.info?.websites || []).slice(0, 3).map((item: any) => httpsUrl(item.url)).filter(Boolean),
    pairUrl: httpsUrl(pair.url) || null,
  } : null;
  return {
    chainId,
    address,
    market,
    security,
    summary: security.status === 'available'
      ? security.score === null ? 'There is not enough verified data to calculate a meaningful safety score.' : security.risks.length ? 'Risk indicators found. Review them before trading.' : 'No listed risk flags were returned. This is not a guarantee of safety.'
      : security.status === 'not-covered' ? 'GoPlus does not currently list security coverage for this chain.' : 'Security provider did not return a result. Treat this token as unverified.',
    updatedAt: new Date().toISOString(),
  };
}

async function recordSafetyObservation(value: Awaited<ReturnType<typeof loadSignal>>) {
  const db = database();
  const price = Number(value.market?.priceUsd);
  const liquidity = Number(value.market?.liquidityUsd);
  const score = value.security.score;
  if (!db || score == null || !Number.isFinite(score) || !Number.isFinite(price) || price <= 0 || !Number.isFinite(liquidity) || liquidity < 0) return;
  const addressKey = value.chainId === RELAY_SOLANA_CHAIN_ID ? value.address : value.address.toLowerCase();
  const thirtyDayBucket = Math.floor(Date.now() / (30 * 86_400_000));
  const sampleId = `${value.chainId}:${addressKey}:${thirtyDayBucket}`;
  await ensureDatabaseSchema();
  await db.query(`INSERT INTO pico_safety_observations
    (sample_id,chain_id,token_address,safety_score,evidence_coverage,baseline_price_usd,baseline_liquidity_usd)
    VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (sample_id) DO NOTHING`,
  [sampleId, value.chainId, value.address, Math.round(score), Math.round(value.security.coverage), price, liquidity]);
}

export const GET: APIRoute = async ({ request, url, clientAddress }) => {
  const chainId = Number(url.searchParams.get('chainId'));
  const address = (url.searchParams.get('address') || '').trim();
  if (!Number.isInteger(chainId) || (!EVM_CHAIN_CONFIG_BY_ID.has(chainId) && chainId !== RELAY_SOLANA_CHAIN_ID) || !safeAddress(address, chainId)) {
    return Response.json({ error: 'Choose a supported chain and enter a valid token address.' }, { status: 400 });
  }
  // fresh=1: the visitor pressed Check on the PicoSafety page, so a copy older than 10 minutes is scanned again (and the
  // new result replaces the saved one for everyone). Anything else (a token row, a link) gets the saved scan at once.
  const maxAgeMs = url.searchParams.get('fresh') === '1' ? MANUAL_REFRESH_MS : KEEP_MS;
  // The tight budget is only for checks that start a new scan (GoPlus documents 30 calls/min on the free plan; 10 burst +
  // 18/min stays below it). A saved scan, or one being scanned right now, costs no provider call, so it only has a
  // flood guard (29 Nov 2026: cached answers used to count against the 18/min too).
  const known = await signalKnown(chainId, address, maxAgeMs);
  const { retryAfterSeconds } = takeRateLimitToken(known ? 'signals-known' : 'signals', clientIp(request, clientAddress), known
    ? { globalCapacity: 600, globalPerSecond: 20, clientCapacity: 30, clientPerSecond: 1 }
    : { globalCapacity: 10, globalPerSecond: 0.3, clientCapacity: 3, clientPerSecond: 0.05 });
  if (retryAfterSeconds) return Response.json({ error: 'PicoSafety checks are busy. Try again shortly.' }, { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } });
  // Pressing Check: one fixed daily number of checks (lib/limits.ts), per account, or per connection when signed out.
  // Token rows, links and cards (no fresh=1) never count. UTC day.
  if (url.searchParams.get('fresh') === '1') {
    const account = await sessionAccount(request).catch(() => null);
    const wait = await sharedRateLimit('safety-day', account ? `acct:${account.namespace}:${account.address}` : clientIp(request, clientAddress), LIMITS.safetyChecks, 86_400);
    if (wait) return Response.json({ error: limitMessage(LIMITS.safetyChecks, 'checks a day') }, { status: 429, headers: { 'Retry-After': String(wait) } });
  }
  const value = await getSignalCached(chainId, address, maxAgeMs);
  try { await recordSafetyObservation(value as Awaited<ReturnType<typeof loadSignal>>); }
  catch (error) { console.warn('[PicoSafety] Could not save a performance sample:', error instanceof Error ? error.message : 'unknown'); }
  return Response.json(value, { headers: { 'Cache-Control': 'private, max-age=60' } });
};

/** The link if it is a well-formed https URL, else ''. */
function httpsUrl(value: unknown) {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

/** Cache key for an address: 0x addresses are case-insensitive, Solana mints are not, so a case variant of a mint
 *  can never overwrite the real token's result (review X3, 26 Nov). */
const addressKey = (address: string) => (address.startsWith('0x') ? address.toLowerCase() : address);

/**
 * Saved scans (owner, 29 Nov 2026): a token is scanned once when it first shows up (Swap and Recent Runners badges,
 * alerts, share images, the PicoSafety page) and that result is served instantly for 24 hours to every visitor and every
 * surface, in memory and in Redis (both sites, across deploys). Only a visitor's own Check on the PicoSafety page scans
 * again, and only when the saved copy is older than 10 minutes; its new result replaces the saved one for everybody.
 * Visitors who press Check at the same moment share one scan, across both sites (a Redis lock per token). A failed provider read never replaces a good saved scan; with
 * nothing saved, the failure is kept 30 seconds so a momentary throttle doesn't pin a token as unverified.
 */
export const KEEP_MS = 24 * 60 * 60_000;
export const MANUAL_REFRESH_MS = 10 * 60_000;
/** How long a visitor waits for a scan another instance is running before getting the older saved copy. */
const WAIT_FOR_OTHER_MS = 20_000;
const FAILED_MS = 30_000;
type Signal = Awaited<ReturnType<typeof loadSignal>>;
const signalFailed = (value: unknown) => (value as { security?: { status?: string } } | null)?.security?.status === 'unavailable';

function remember(key: string, savedAt: number, value: unknown, expiresAt: number) {
  cache.delete(key); // re-inserted last: the Map's order is oldest first
  cache.set(key, { savedAt, expiresAt, value });
  if (cache.size <= 2_000) return;
  for (const [cacheKey, item] of cache) if (item.expiresAt <= Date.now()) cache.delete(cacheKey);
  for (const cacheKey of cache.keys()) { if (cache.size <= 2_000) break; cache.delete(cacheKey); }
}

/** The saved scan if it is younger than `maxAgeMs` (memory first, then Redis). */
async function savedSignal(key: string, maxAgeMs: number) {
  const found = cache.get(key);
  if (found && found.expiresAt > Date.now() && Date.now() - found.savedAt < maxAgeMs) return found;
  const shared = await cacheGet<{ savedAt: number; value: unknown }>(`signal:v4:${key}`).catch(() => null);
  if (!shared || Date.now() - shared.savedAt >= KEEP_MS) return null;
  if (!found || found.savedAt < shared.savedAt || signalFailed(found.value)) remember(key, shared.savedAt, shared.value, shared.savedAt + KEEP_MS);
  return Date.now() - shared.savedAt < maxAgeMs ? shared : null;
}

/** The saved scan held in this instance's memory (no Redis read, no scan). */
export function peekSignal(chainId: number, address: string) {
  const found = cache.get(`${chainId}:${addressKey(address)}`);
  return found && found.expiresAt > Date.now() ? found.value as Signal : null;
}

/** True when a check needs no new scan: a saved copy young enough, or a scan already on its way. */
async function signalKnown(chainId: number, address: string, maxAgeMs = KEEP_MS) {
  const key = `${chainId}:${addressKey(address)}`;
  return inFlight.has(key) || Boolean(await savedSignal(key, maxAgeMs));
}

export async function getSignalCached(chainId: number, address: string, maxAgeMs = KEEP_MS): Promise<Signal> {
  const key = `${chainId}:${addressKey(address)}`;
  const saved = await savedSignal(key, maxAgeMs);
  if (saved) return saved.value as Signal;
  let pending = inFlight.get(key);
  if (!pending) {
    pending = (async () => {
      // One scan per token at a time across both sites: if another instance is already scanning it, wait for its result.
      if (!(await tryLock(`signal-scan:${key}`, 30).catch(() => true))) {
        for (let waited = 0; waited < WAIT_FOR_OTHER_MS; waited += 1_000) {
          await new Promise((resolve) => setTimeout(resolve, 1_000));
          const done = await savedSignal(key, maxAgeMs);
          if (done) return done.value;
        }
        const older = await savedSignal(key, KEEP_MS);
        if (older) return older.value;
      }
      const value = await loadSignal(chainId, address);
      if (signalFailed(value)) {
        const previous = await savedSignal(key, KEEP_MS);
        if (previous && !signalFailed(previous.value)) return previous.value;
        remember(key, Date.now(), value, Date.now() + FAILED_MS);
        return value;
      }
      const now = Date.now();
      remember(key, now, value, now + KEEP_MS);
      void cacheSet(`signal:v4:${key}`, { savedAt: now, value }, KEEP_MS / 1000).catch(() => undefined);
      // Launches badges are built from this result: drop the old badge so the next list shows the new score.
      void cacheSet(`safety-badge:${chainId}:${address.toLowerCase()}`, null, 1).catch(() => undefined);
      return value;
    })().finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
  }
  return await pending as Signal;
}

export function isSupportedSignalToken(chainId: number, address: string) {
  return Number.isInteger(chainId) && (EVM_CHAIN_CONFIG_BY_ID.has(chainId) || chainId === RELAY_SOLANA_CHAIN_ID) && safeAddress(address, chainId);
}
