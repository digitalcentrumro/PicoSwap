import type { APIRoute } from 'astro';
import { publicMessage } from '../../lib/public-error';
import { env } from 'node:process';
import { PublicKey } from '@solana/web3.js';
import { takeClientRateLimitToken, takeGlobalRateLimitToken } from '../../server/rate-limit';
import { clientIp } from '../../server/client-ip';
import { cached, sharedBudget } from '../../server/redis';

export const prerender = false;

const PUBLIC_MAINNET_RPC_URL = 'https://api.mainnet.solana.com';
const ALCHEMY_KEY = (env.ALCHEMY_API_KEY || import.meta.env.ALCHEMY_API_KEY || '').trim();
const PRIMARY_RPC_URL = (env.ALCHEMY_SOLANA_RPC_URL || import.meta.env.ALCHEMY_SOLANA_RPC_URL || '').trim()
  || (ALCHEMY_KEY ? `https://solana-mainnet.g.alchemy.com/v2/${ALCHEMY_KEY}` : PUBLIC_MAINNET_RPC_URL);
const FALLBACK_RPC_URL = (env.SOLANA_RPC_FALLBACK_URL || import.meta.env.SOLANA_RPC_FALLBACK_URL || '').trim() || PUBLIC_MAINNET_RPC_URL;
const FALLBACK_ENABLED = normalizeRpcUrl(PRIMARY_RPC_URL) !== normalizeRpcUrl(FALLBACK_RPC_URL);
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/;
const MAX_BODY_BYTES = 128 * 1024;
const CLIENT_CAPACITY = 3;
const CLIENT_REFILL_PER_SECOND = 2;
// One cap a second protects the Alchemy key across every visitor of both sites (Redis; see ALCHEMY_EVM_PER_SEC in
// api/alchemy/[chain].ts). The always-on local app gets 2 of its own.
const ALCHEMY_SOLANA_PER_SEC = import.meta.env.DEV ? 2 : Math.max(1, Math.floor(Number(env.ALCHEMY_SOLANA_PER_SEC || import.meta.env.ALCHEMY_SOLANA_PER_SEC)) || 6);
// One burst token plus two refills stays below Solana's four-per-method public limit.
const PUBLIC_GLOBAL_CAPACITY = 1;
const PUBLIC_GLOBAL_REFILL_PER_SECOND = 2;
const PROVIDER_TIMEOUT_MS = 12_000;

let primaryCooldownUntil = 0;

type RpcRequest = {
  id?: string | number | null;
  method?: string;
  params?: unknown[];
};

function json(body: unknown, status: number, headers: HeadersInit = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });
}

function normalizeRpcUrl(value: string) {
  try {
    const url = new URL(value);
    url.hash = '';
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    return url.toString().replace(/\/$/, '');
  } catch {
    return value.trim().replace(/\/+$/, '');
  }
}

/** Answers that are the same for everyone for a moment, shared through Redis (seconds). getSlot moves every ~400 ms,
 *  so 2 s is fine for the app's uses; blockhashes are never shared (a transaction needs a fresh one). The genesis hash
 *  never changes. Only the result is cached; every caller gets its own JSON-RPC id back. */
const SHARED_METHODS: Record<string, number> = { getSlot: 2, getGenesisHash: 3600 };

/** An upstream answer that can't be shared (error, rate limit): replayed to every caller that waited for it. */
class UnsharedAnswer extends Error {
  constructor(readonly status: number, readonly body: string, readonly headers: Record<string, string>) { super('unshared rpc answer'); }
}

function retryAfterSeconds(header: string | null, fallback = 1) {
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds > 0) return Math.min(30, Math.max(1, Math.ceil(seconds)));
    const date = Date.parse(header);
    if (Number.isFinite(date)) return Math.min(30, Math.max(1, Math.ceil((date - Date.now()) / 1000)));
  }
  return fallback;
}

function retryableProviderStatus(status: number) {
  return status === 403 || status === 408 || status === 429 || status >= 500;
}

function providerError(status: number, provider: 'primary' | 'fallback', retryAfter?: string | null) {
  const isRateLimited = status === 429;
  const message = status === 403
    ? 'A Solana RPC provider rejected the request. Check the server-side RPC configuration.'
    : isRateLimited
      ? 'Solana history is busy. Wait a moment and retry.'
      : `The ${provider} Solana RPC provider is temporarily unavailable.`;
  const headers: HeadersInit = isRateLimited
    ? { 'retry-after': String(retryAfterSeconds(retryAfter || null)) }
    : {};
  return json({ error: { message } }, isRateLimited ? 429 : 502, headers);
}

function tooManyRequests(retryAfter: number, message: string) {
  return json(
    { error: { message } },
    429,
    { 'retry-after': String(Math.max(1, retryAfter)) },
  );
}

/** 0 = go ahead; otherwise seconds to wait. Alchemy: the budget both sites share; a public RPC: this instance's bucket. */
async function primaryRateLimit(url: string) {
  return url.includes('solana-mainnet.g.alchemy.com')
    ? sharedBudget('alchemy-solana', ALCHEMY_SOLANA_PER_SEC, 1).catch(() => 0)
    : takeGlobalRateLimitToken('solana-rpc-primary', { capacity: PUBLIC_GLOBAL_CAPACITY, refillPerSecond: PUBLIC_GLOBAL_REFILL_PER_SECOND });
}

async function callRpc(url: string, payload: string) {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: payload,
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
  });
}

async function readLimitedBody(request: Request, limit: number) {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

async function relayRpcResponse(upstream: Response) {
  return new Response(await upstream.text(), {
    status: 200,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

function validPublicKey(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 44 || !BASE58.test(value)) return false;
  try {
    new PublicKey(value);
    return true;
  } catch {
    return false;
  }
}

const ENCODINGS = new Set(['base58', 'base64', 'base64+zstd', 'jsonParsed']);
const COMMITMENTS = new Set(['processed', 'confirmed', 'finalized']);
const configOf = (raw: unknown) => (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {});
const commitmentOf = (raw: unknown, key = 'commitment') => {
  const value = configOf(raw)[key];
  return typeof value === 'string' && COMMITMENTS.has(value) ? value : 'confirmed';
};

/**
 * Read options the caller set, from a whitelist (wallet libraries ask for base64; our own lookups send none and get
 * jsonParsed). Unknown keys are dropped, as before.
 */
function readOptions(raw: unknown, fallbackEncoding: string) {
  const config = configOf(raw);
  const out: Record<string, unknown> = {
    encoding: typeof config.encoding === 'string' && ENCODINGS.has(config.encoding) ? config.encoding : fallbackEncoding,
    commitment: commitmentOf(raw),
  };
  const slice = configOf(config.dataSlice);
  if (Number.isInteger(slice.offset) && Number.isInteger(slice.length) && Number(slice.offset) >= 0 && Number(slice.length) >= 0 && Number(slice.length) <= 10_000_000) {
    out.dataSlice = { offset: slice.offset, length: slice.length };
  }
  if (Number.isInteger(config.minContextSlot)) out.minContextSlot = config.minContextSlot;
  return out;
}

function buildParams(method: string, params: unknown[]) {
  if (method === 'getSignaturesForAddress') {
    const [address, rawConfig] = params;
    if (!validPublicKey(address)) throw new Error('Enter a valid Solana public wallet address.');
    const config = rawConfig && typeof rawConfig === 'object' ? rawConfig as Record<string, unknown> : {};
    const limit = Number(config.limit ?? 1000);
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new Error('History page size must be between 1 and 1,000.');
    const before = config.before;
    if (before !== undefined && (typeof before !== 'string' || before.length > 128 || !BASE58.test(before))) {
      throw new Error('The history cursor is invalid.');
    }
    return [address, { limit, commitment: 'confirmed', ...(before ? { before } : {}) }];
  }

  if (method === 'getTransaction') {
    const [signature] = params;
    if (typeof signature !== 'string' || signature.length > 128 || !BASE58.test(signature)) {
      throw new Error('The transaction signature is invalid.');
    }
    return [signature, {
      encoding: 'jsonParsed',
      commitment: 'confirmed',
      maxSupportedTransactionVersion: 1,
    }];
  }

  if (method === 'getAccountInfo') {
    const [address] = params;
    if (!validPublicKey(address)) throw new Error('Enter a valid Solana token mint address.');
    return [address, readOptions(params[1], 'jsonParsed')];
  }

  if (method === 'getBalance' || method === 'getTokenAccountBalance') {
    const [address] = params;
    if (!validPublicKey(address)) throw new Error('Enter a valid Solana address.');
    return [address, { commitment: commitmentOf(params[1]) }];
  }

  if (method === 'getTokenAccountsByOwner') {
    const [owner, rawFilter] = params;
    if (!validPublicKey(owner) || !rawFilter || typeof rawFilter !== 'object') throw new Error('The token account request is invalid.');
    const filter = rawFilter as Record<string, unknown>;
    const mint = filter.mint;
    const programId = filter.programId;
    if (mint !== undefined && !validPublicKey(mint)) throw new Error('The token mint is invalid.');
    if (programId !== undefined && !validPublicKey(programId)) throw new Error('The token program is invalid.');
    if ((mint === undefined) === (programId === undefined)) throw new Error('Choose one token mint or token program.');
    return [owner, mint !== undefined ? { mint } : { programId }, readOptions(params[2], 'jsonParsed')];
  }

  if (method === 'getMultipleAccounts') {
    const [addresses] = params;
    if (!Array.isArray(addresses) || addresses.length < 1 || addresses.length > 100 || !addresses.every(validPublicKey)) {
      throw new Error('Request between 1 and 100 valid Solana addresses.');
    }
    return [addresses, readOptions(params[1], 'jsonParsed')];
  }

  if (method === 'getLatestBlockhash' || method === 'getRecentBlockhash') {
    return [{ commitment: 'confirmed' }];
  }

  if (method === 'getBlockHeight' || method === 'getSlot') {
    return [{ commitment: 'confirmed' }];
  }

  if (method === 'getFeeForMessage') {
    const [message] = params;
    if (typeof message !== 'string' || message.length > 16_384) throw new Error('The transaction message is invalid.');
    return [message, { commitment: 'confirmed' }];
  }

  if (method === 'getSignatureStatuses') {
    const [signatures] = params;
    if (!Array.isArray(signatures) || signatures.length < 1 || signatures.length > 256 ||
      !signatures.every((signature) => typeof signature === 'string' && signature.length <= 128 && BASE58.test(signature))) {
      throw new Error('Request between 1 and 256 valid transaction signatures.');
    }
    return [signatures, { searchTransactionHistory: true }];
  }

  if (method === 'getMinimumBalanceForRentExemption') {
    const [size] = params;
    if (!Number.isInteger(size) || Number(size) < 0 || Number(size) > 10_000_000) throw new Error('The account size is invalid.');
    return [size, { commitment: 'confirmed' }];
  }

  if (method === 'getRecentPrioritizationFees') {
    const [addresses] = params;
    if (addresses === undefined) return [];
    if (!Array.isArray(addresses) || addresses.length > 128 || !addresses.every(validPublicKey)) {
      throw new Error('The prioritization-fee address list is invalid.');
    }
    return [addresses];
  }

  if (method === 'simulateTransaction') {
    const [transaction] = params;
    if (typeof transaction !== 'string' || transaction.length > 16_384) throw new Error('The transaction simulation payload is invalid.');
    // replaceRecentBlockhash lets a quote older than ~60 s still simulate (Jupiter offers); it can't be combined with sigVerify.
    const config = configOf(params[1]);
    const replace = config.replaceRecentBlockhash === true;
    return [transaction, {
      encoding: config.encoding === 'base58' ? 'base58' : 'base64', commitment: commitmentOf(params[1]),
      sigVerify: !replace && config.sigVerify === true, replaceRecentBlockhash: replace,
      ...(config.innerInstructions === true ? { innerInstructions: true } : {}),
    }];
  }

  if (method === 'sendTransaction') {
    const [transaction] = params;
    if (typeof transaction !== 'string' || transaction.length > 16_384 || !/^[A-Za-z0-9+/=_-]+$/.test(transaction)) {
      throw new Error('The signed transaction payload is invalid.');
    }
    // Keep the caller's preflight choice: a transaction the wallet already simulated is not simulated again.
    const config = configOf(params[1]);
    const retries = Number(config.maxRetries);
    return [transaction, {
      encoding: config.encoding === 'base58' ? 'base58' : 'base64', skipPreflight: config.skipPreflight === true,
      preflightCommitment: commitmentOf(params[1], 'preflightCommitment'),
      maxRetries: Number.isInteger(retries) && retries >= 0 && retries <= 5 ? retries : 3,
      ...(Number.isInteger(config.minContextSlot) ? { minContextSlot: config.minContextSlot } : {}),
    }];
  }

  if (method === 'getVersion' || method === 'getGenesisHash') return [];
  if (method === 'isBlockhashValid') {
    const [blockhash] = params;
    if (typeof blockhash !== 'string' || blockhash.length > 64 || !BASE58.test(blockhash)) throw new Error('The blockhash is invalid.');
    return [blockhash, { commitment: 'confirmed' }];
  }

  throw new Error('This Solana RPC method is not available through the app RPC.');
}

export const POST: APIRoute = async ({ request, clientAddress }) => {
  if (!request.headers.get('content-type')?.includes('application/json')) {
    return json({ error: { message: 'Send a JSON-RPC request.' } }, 415);
  }
  const declaredLength = Number(request.headers.get('content-length') || 0);
  if (declaredLength > MAX_BODY_BYTES) return json({ error: { message: 'RPC request is too large.' } }, 413);

  let payload: RpcRequest;
  try {
    const rawBody = await readLimitedBody(request, MAX_BODY_BYTES);
    if (rawBody === null) return json({ error: { message: 'RPC request is too large.' } }, 413);
    payload = JSON.parse(rawBody) as RpcRequest;
  } catch {
    return json({ error: { message: 'The RPC request is not valid JSON.' } }, 400);
  }

  const method = payload.method;
  const allowedMethods = new Set([
    'getSignaturesForAddress', 'getTransaction', 'getAccountInfo', 'getBalance', 'getTokenAccountBalance',
    'getTokenAccountsByOwner', 'getMultipleAccounts', 'getLatestBlockhash', 'getRecentBlockhash',
    'getBlockHeight', 'getSlot', 'getFeeForMessage', 'getSignatureStatuses',
    'getMinimumBalanceForRentExemption', 'getRecentPrioritizationFees', 'simulateTransaction',
    'sendTransaction', 'getVersion', 'getGenesisHash', 'isBlockhashValid',
  ]);
  if (typeof method !== 'string' || !allowedMethods.has(method)) {
    return json({ error: { message: 'This Solana RPC method is not available through the history service.' } }, 400);
  }
  if (!Array.isArray(payload.params)) return json({ error: { message: 'RPC params must be an array.' } }, 400);

  let params: unknown[];
  try {
    params = buildParams(method, payload.params);
  } catch (error) {
    return json({ error: { message: publicMessage(error, 'RPC params are invalid.') } }, 400);
  }

  const clientKey = clientIp(request, clientAddress);
  const clientRetryAfter = takeClientRateLimitToken('solana-rpc-ip', clientKey, {
    capacity: CLIENT_CAPACITY,
    refillPerSecond: CLIENT_REFILL_PER_SECOND,
  });
  if (clientRetryAfter > 0) {
    return tooManyRequests(clientRetryAfter, 'This IP is making history requests too quickly. Wait a moment and retry.');
  }

  const id = payload.id ?? method;
  const sharedTtl = SHARED_METHODS[method];
  if (sharedTtl) {
    try {
      const result = await cached(`rpc:sol:${method}:${JSON.stringify(params)}`, sharedTtl, async () => {
        const response = await forwardUpstream(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }));
        const body = await response.text();
        let parsed: { result?: unknown; error?: unknown } | null = null;
        try { parsed = JSON.parse(body); } catch { /* replayed below */ }
        if (response.status !== 200 || !parsed || parsed.error !== undefined || parsed.result === undefined || parsed.result === null) {
          throw new UnsharedAnswer(response.status, body, Object.fromEntries(response.headers.entries()));
        }
        return parsed.result;
      });
      return json({ jsonrpc: '2.0', id, result }, 200);
    } catch (error) {
      if (!(error instanceof UnsharedAnswer)) return json({ error: { message: 'Could not reach the Solana RPC provider.' } }, 502);
      let body = error.body;
      try { const parsed = JSON.parse(body); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'jsonrpc' in parsed) body = JSON.stringify({ ...parsed, id }); } catch { /* keep as is */ }
      return new Response(body, { status: error.status, headers: error.headers });
    }
  }

  return forwardUpstream(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
};

/** The primary RPC (Alchemy), then the public fallback, each behind its global rate limit and cooldown. */
async function forwardUpstream(rpcPayload: string): Promise<Response> {
  const canUsePrimary = Date.now() >= primaryCooldownUntil;
  let fallbackReason: 'rate-limited' | 'provider-error' | 'network-error' | 'cooldown' = 'provider-error';
  let primaryStatus = 0;
  let primaryRetryAfter: string | null = null;

  if (canUsePrimary) {
    const primaryLimit = await primaryRateLimit(PRIMARY_RPC_URL);
    if (primaryLimit > 0) {
      primaryStatus = 429;
      fallbackReason = 'rate-limited';
      if (!FALLBACK_ENABLED) return tooManyRequests(primaryLimit, 'Solana RPC capacity reached. Wait a moment and retry.');
      primaryCooldownUntil = Date.now() + Math.max(1, primaryLimit) * 1000;
    } else {
      try {
        const primary = await callRpc(PRIMARY_RPC_URL, rpcPayload);
        if (primary.ok) return relayRpcResponse(primary);
        primaryStatus = primary.status;
        primaryRetryAfter = primary.headers.get('retry-after');
        if (!retryableProviderStatus(primary.status)) return providerError(primary.status, 'primary');
        fallbackReason = primary.status === 429 ? 'rate-limited' : 'provider-error';
        if (FALLBACK_ENABLED) {
          primaryCooldownUntil = Date.now() + retryAfterSeconds(primaryRetryAfter, 2) * 1000;
        }
      } catch (error) {
        fallbackReason = 'network-error';
        if (FALLBACK_ENABLED) primaryCooldownUntil = Date.now() + 2_000;
        if (!FALLBACK_ENABLED) {
          const message = error instanceof Error && error.name === 'TimeoutError'
            ? 'Solana RPC took too long to answer. Wait a moment, then retry.'
            : 'Could not reach the configured Solana RPC provider.';
          return json({ error: { message } }, 502);
        }
      }
    }
  } else {
    fallbackReason = 'cooldown';
    primaryStatus = 429;
  }

  if (!FALLBACK_ENABLED) {
    return providerError(primaryStatus || 503, 'primary', primaryRetryAfter);
  }

  const fallbackLimit = takeGlobalRateLimitToken('solana-rpc-public-fallback', {
    capacity: PUBLIC_GLOBAL_CAPACITY,
    refillPerSecond: PUBLIC_GLOBAL_REFILL_PER_SECOND,
  });
  if (fallbackLimit > 0) {
    return tooManyRequests(fallbackLimit, 'The backup Solana RPC is busy. Wait a moment and retry.');
  }

  try {
    const fallback = await callRpc(FALLBACK_RPC_URL, rpcPayload);
    if (!fallback.ok) return providerError(fallback.status, 'fallback', fallback.headers.get('retry-after'));
    return relayRpcResponse(fallback);
  } catch {
    const message = fallbackReason === 'rate-limited'
      ? 'The primary RPC was rate-limited and the backup provider could not be reached.'
      : fallbackReason === 'cooldown'
        ? 'Solana history providers are temporarily busy. Wait a moment and retry.'
        : 'The primary RPC is unavailable and the backup provider could not be reached.';
    return json({ error: { message } }, 502);
  }
}
