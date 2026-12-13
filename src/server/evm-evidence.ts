import { env } from 'node:process';
import { toFunctionSelector } from 'viem';
import { EVM_CHAIN_CONFIG_BY_ID } from '../lib/chain-registry';
import { loadExplorerEvidence, recentTransferAddresses } from './explorer-evidence';

/**
 * PicoSwap's own token checks for EVM chains GoPlus does not cover. Returns data in the same shape as
 * GoPlus token_security, so the shared scorer treats every chain the same way. Every value we cannot
 * establish is left out (unknown) rather than guessed.
 *
 * Sources: the chain's RPC (bytecode, proxy slot, owner, sell/buy simulation) and, where available,
 * the chain's Blockscout explorer (holders with contract flags, verification, LP token holders).
 */

// Chains served by Blockscout's keyed multi-chain API (checked live; Base, Polygon and zkSync need a paid tier).
const BLOCKSCOUT_PRO_CHAINS = new Set([1, 10, 42161, 4663, 5042, 42220, 57073, 480, 534352, 4326]);
const blockscoutKey = () => (env.BLOCKSCOUT_API_KEY ?? (import.meta.env as Record<string, string | undefined>).BLOCKSCOUT_API_KEY ?? '').trim();
// Public instances, used when no key is set or the keyed API fails.
const BLOCKSCOUT_BY_CHAIN: Record<number, string> = {
  42220: 'https://celo.blockscout.com/api/v2',
  57073: 'https://explorer.inkonchain.com/api/v2',
  4326: 'https://megaeth.blockscout.com/api/v2',
};

const TIMEOUT_MS = 8_000;
const ZERO = '0x0000000000000000000000000000000000000000';
const BURN_ADDRESS = /^0x(0{40}|0{36}dead)$/i;
const EIP1967_IMPLEMENTATION_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
const EIP1167_PREFIX = '363d3d373d3d3d363d73';
// Fixed addresses used only inside simulated calls (state overrides); nothing is ever sent on-chain.
const SIM_CALLER = '0x00000000000000000000000000000000000c0ffe';
const SIM_BACKUP = '0x00000000000000000000000000000000000ba5e0';
const SIM_RECIPIENT = '0x00000000000000000000000000000000000b0b00';

// ---------- Simulation helper bytecode ----------
// Called by SIM_CALLER with (token, recipient, amount): reads token.balanceOf(recipient), calls
// token.transfer(recipient, amount) as this address, reads the balance again, returns (before, success, after).
// Any other caller (e.g. the token calling back into a pool mid-transfer) is forwarded by DELEGATECALL to the
// original code placed at SIM_BACKUP, so callbacks behave exactly as on-chain.
function assemble(program: Array<string | number | [string, string]>) {
  const OPS: Record<string, number> = {
    CALLER: 0x33, EQ: 0x14, JUMPI: 0x57, JUMPDEST: 0x5b, CALLDATASIZE: 0x36, CALLDATACOPY: 0x37, DELEGATECALL: 0xf4,
    GAS: 0x5a, RETURNDATASIZE: 0x3d, RETURNDATACOPY: 0x3e, REVERT: 0xfd, RETURN: 0xf3, MSTORE: 0x52, SHL: 0x1b,
    CALLDATALOAD: 0x35, STATICCALL: 0xfa, CALL: 0xf1, POP: 0x50,
  };
  const labels = new Map<string, number>();
  const sizeOf = (item: string | number | [string, string]) => Array.isArray(item) ? 1 + (item[1].startsWith('@') ? 2 : item[1].length / 2) : 1;
  let offset = 0;
  for (const item of program) {
    if (typeof item === 'string' && item.endsWith(':')) labels.set(item.slice(0, -1), offset);
    else offset += sizeOf(item);
  }
  let out = '';
  for (const item of program) {
    if (typeof item === 'string' && item.endsWith(':')) continue;
    if (Array.isArray(item)) {
      const [op, value] = item;
      const bytes = value.startsWith('@') ? labels.get(value.slice(1))!.toString(16).padStart(4, '0') : value;
      out += (0x5f + bytes.length / 2).toString(16) + bytes; // PUSHn
      if (!op.startsWith('PUSH')) throw new Error('bad op');
    } else {
      const code = OPS[item as string];
      if (code === undefined) throw new Error(`Unknown opcode ${item}`);
      out += code.toString(16).padStart(2, '0');
    }
  }
  return `0x${out}`;
}
const addr = (value: string) => value.slice(2).toLowerCase();
export const SIM_HELPER_CODE = assemble([
  'CALLER', ['PUSH20', addr(SIM_CALLER)], 'EQ', ['PUSH2', '@test'], 'JUMPI',
  // Forward everything else to the original code.
  'CALLDATASIZE', ['PUSH1', '00'], ['PUSH1', '00'], 'CALLDATACOPY',
  ['PUSH1', '00'], ['PUSH1', '00'], 'CALLDATASIZE', ['PUSH1', '00'], ['PUSH20', addr(SIM_BACKUP)], 'GAS', 'DELEGATECALL',
  'RETURNDATASIZE', ['PUSH1', '00'], ['PUSH1', '00'], 'RETURNDATACOPY',
  ['PUSH2', '@ok'], 'JUMPI',
  'RETURNDATASIZE', ['PUSH1', '00'], 'REVERT',
  'ok:', 'JUMPDEST', 'RETURNDATASIZE', ['PUSH1', '00'], 'RETURN',
  'test:', 'JUMPDEST',
  // balanceOf(recipient) calldata at memory 0x00
  ['PUSH4', '70a08231'], ['PUSH1', 'e0'], 'SHL', ['PUSH1', '00'], 'MSTORE',
  ['PUSH1', '20'], 'CALLDATALOAD', ['PUSH1', '04'], 'MSTORE',
  ['PUSH1', '20'], ['PUSH1', '80'], ['PUSH1', '24'], ['PUSH1', '00'], ['PUSH1', '00'], 'CALLDATALOAD', 'GAS', 'STATICCALL', 'POP',
  // transfer(recipient, amount) calldata at memory 0x100
  ['PUSH4', 'a9059cbb'], ['PUSH1', 'e0'], 'SHL', ['PUSH2', '0100'], 'MSTORE',
  ['PUSH1', '20'], 'CALLDATALOAD', ['PUSH2', '0104'], 'MSTORE',
  ['PUSH1', '40'], 'CALLDATALOAD', ['PUSH2', '0124'], 'MSTORE',
  ['PUSH1', '00'], ['PUSH1', '00'], ['PUSH1', '44'], ['PUSH2', '0100'], ['PUSH1', '00'], ['PUSH1', '00'], 'CALLDATALOAD', 'GAS', 'CALL',
  ['PUSH1', 'a0'], 'MSTORE',
  ['PUSH1', '20'], ['PUSH1', 'c0'], ['PUSH1', '24'], ['PUSH1', '00'], ['PUSH1', '00'], 'CALLDATALOAD', 'GAS', 'STATICCALL', 'POP',
  ['PUSH1', '60'], ['PUSH1', '80'], 'RETURN',
]);

// ---------- RPC ----------
function rpcUrls(chainId: number) {
  const config = EVM_CHAIN_CONFIG_BY_ID.get(chainId);
  if (!config) return [];
  const key = (env.ALCHEMY_API_KEY || import.meta.env.ALCHEMY_API_KEY || '').trim();
  return [key && config.alchemyNetwork ? `https://${config.alchemyNetwork}.g.alchemy.com/v2/${key}` : '', config.fallbackRpcUrl].filter(Boolean);
}

async function rpc<T>(chainId: number, method: string, params: unknown[], publicFirst = false): Promise<T> {
  let lastError: unknown = new Error('No RPC configured');
  const urls = publicFirst ? [...rpcUrls(chainId)].reverse() : rpcUrls(chainId);
  for (const url of urls) {
    try {
      const response = await fetch(url, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`RPC ${method} returned ${response.status}`);
      const body = await response.json() as { result?: T; error?: { message?: string } };
      // For event searches a refusal is usually a plan or range limit on that endpoint: try the next one.
      if (body.error) throw Object.assign(new Error('RPC error'), { rpcError: method !== 'eth_getLogs' });
      if (body.result === undefined) throw new Error('RPC returned no result');
      return body.result;
    } catch (error) {
      // An execution error (revert) is a real answer; don't retry it on another endpoint.
      if ((error as { rpcError?: boolean }).rpcError) throw error;
      lastError = error;
    }
  }
  throw lastError;
}

const word = (value: string) => value.replace(/^0x/, '').toLowerCase().padStart(64, '0');
const call = (chainId: number, to: string, data: string) => rpc<string>(chainId, 'eth_call', [{ to, data }, 'latest']);
const asAddress = (hex: string | null | undefined) => hex && hex.length >= 66 ? `0x${hex.slice(-40)}` : null;

async function balanceOf(chainId: number, token: string, holder: string) {
  const result = await call(chainId, token, `0x70a08231${word(holder)}`);
  return BigInt(result.length > 2 ? result.slice(0, 66) : '0x0');
}

async function ownerOf(chainId: number, token: string) {
  for (const selector of ['0x8da5cb5b', '0x893d20e8']) { // owner(), getOwner()
    try {
      const owner = asAddress(await call(chainId, token, selector));
      if (owner) return owner;
    } catch { /* function not present */ }
  }
  return null;
}

/** Runs token.transfer(recipient, amount) as `from` in a simulated call and measures what the recipient received. */
async function simulateTransfer(chainId: number, token: string, from: string, recipient: string, amount: bigint) {
  const fromCode = await rpc<string>(chainId, 'eth_getCode', [from, 'latest']);
  const overrides: Record<string, { code: string }> = { [from]: { code: SIM_HELPER_CODE } };
  if (fromCode && fromCode !== '0x') overrides[SIM_BACKUP] = { code: fromCode };
  try {
    const result = await rpc<string>(chainId, 'eth_call', [
      { from: SIM_CALLER, to: from, data: `0x${word(token)}${word(recipient)}${amount.toString(16).padStart(64, '0')}`, gas: '0x1c9c380' },
      'latest', overrides,
    ]);
    const hex = result.replace(/^0x/, '');
    if (hex.length < 192) return { ok: false, received: 0n };
    const before = BigInt(`0x${hex.slice(0, 64)}`);
    const success = BigInt(`0x${hex.slice(64, 128)}`) === 1n;
    const after = BigInt(`0x${hex.slice(128, 192)}`);
    return { ok: success, received: after > before ? after - before : 0n };
  } catch {
    return { ok: false, received: 0n };
  }
}

// ---------- Explorer ----------
type BlockscoutHolder = { address?: { hash?: string; is_contract?: boolean }; value?: string };
async function blockscout<T>(chainId: number, path: string): Promise<T | null> {
  const key = blockscoutKey();
  const urls = [
    key && BLOCKSCOUT_PRO_CHAINS.has(chainId) ? `https://api.blockscout.com/${chainId}/api/v2${path}${path.includes('?') ? '&' : '?'}apikey=${encodeURIComponent(key)}` : '',
    BLOCKSCOUT_BY_CHAIN[chainId] ? `${BLOCKSCOUT_BY_CHAIN[chainId]}${path}` : '',
  ].filter(Boolean);
  for (const url of urls) {
    try {
      const response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (response.ok) return await response.json() as T;
    } catch { /* try the next source */ }
  }
  return null;
}

async function holderRecords(chainId: number, token: string, totalSupply: bigint | null) {
  if (!totalSupply || totalSupply <= 0n) return null;
  const page = await blockscout<{ items?: BlockscoutHolder[] }>(chainId, `/tokens/${token}/holders`);
  if (!page?.items) return null;
  return page.items.filter((item) => item.address?.hash && item.value).map((item) => ({
    address: item.address!.hash!,
    percent: Number((BigInt(item.value!) * 1_000_000n) / totalSupply) / 1_000_000,
    is_contract: item.address!.is_contract ? '1' : '0',
    is_locked: BURN_ADDRESS.test(item.address!.hash!) ? 1 : 0,
  }));
}

/**
 * Without an explorer, find a real wallet that holds the token from recent Transfer events, so the sell
 * simulation can still run. RPCs cap the block range differently, so the window shrinks until it is accepted.
 */
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
export async function recentHolderWallet(chainId: number, token: string): Promise<string | null> {
  const latest = Number(BigInt(await rpc<string>(chainId, 'eth_blockNumber', [])));
  // Alchemy's free tier caps event searches at 10 blocks, so these go to the chain's public RPC first.
  const getLogs = (from: number, to: number) => rpc<Array<{ topics: string[] }>>(chainId, 'eth_getLogs', [{
    address: token, topics: [TRANSFER_TOPIC], fromBlock: `0x${Math.max(0, from).toString(16)}`, toBlock: `0x${to.toString(16)}`,
  }], true);
  let span = 0;
  let logs: Array<{ topics: string[] }> = [];
  for (const candidate of [50_000, 10_000, 999]) {
    try { logs = await getLogs(latest - candidate + 1, latest); span = candidate; break; } catch { /* range refused; shrink */ }
  }
  if (!span) return null;
  const checked = new Set<string>();
  for (let window = 1; window <= 6; window += 1) {
    // Senders (sellers) often still hold some; receivers are buyers. Newest first, wallets only.
    const participants = logs.reverse().flatMap((log) => [asAddress(log.topics[1]), asAddress(log.topics[2])])
      .filter((value): value is string => Boolean(value) && !BURN_ADDRESS.test(value!) && !checked.has(value!.toLowerCase()));
    for (const wallet of [...new Set(participants.map((value) => value.toLowerCase()))].slice(0, 8)) {
      checked.add(wallet);
      const [code, balance] = await Promise.all([
        rpc<string>(chainId, 'eth_getCode', [wallet, 'latest']).catch(() => '0x?'),
        balanceOf(chainId, token, wallet).catch(() => 0n),
      ]);
      if (code === '0x' && balance > 0n) return wallet;
    }
    const to = latest - span * window;
    if (to <= 0) break;
    logs = await getLogs(to - span + 1, to).catch(() => []);
  }
  return null;
}

/**
 * Uniswap V4 keeps every pool inside one PoolManager contract, so a V4 pool has a 32-byte id instead of an address
 * that holds the tokens. Every V4 swap moves the token in or out of the PoolManager, so it is the contract that shows
 * up most in the token's recent Transfer events (and holds a balance). Used only as the counterparty of the simulated
 * buy and sell (owner, 26 Nov: Elysium tokens on V4 got no score because those checks never ran).
 */
export async function v4PoolManager(chainId: number, token: string): Promise<string | null> {
  const latest = Number(BigInt(await rpc<string>(chainId, 'eth_blockNumber', [])));
  let logs: Array<{ topics: string[] }> = [];
  for (const span of [50_000, 10_000, 999]) {
    try {
      logs = await rpc<Array<{ topics: string[] }>>(chainId, 'eth_getLogs', [{
        address: token, topics: [TRANSFER_TOPIC], fromBlock: `0x${Math.max(0, latest - span + 1).toString(16)}`, toBlock: `0x${latest.toString(16)}`,
      }], true);
      break;
    } catch { /* range refused; shrink */ }
  }
  const counts = new Map<string, number>();
  for (const log of logs) {
    for (const value of [asAddress(log.topics[1]), asAddress(log.topics[2])]) {
      if (!value || BURN_ADDRESS.test(value)) continue;
      const key = value.toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  for (const [address, seen] of ranked) {
    if (seen < 3) break;
    const [code, balance] = await Promise.all([
      rpc<string>(chainId, 'eth_getCode', [address, 'latest']).catch(() => '0x'),
      balanceOf(chainId, token, address).catch(() => 0n),
    ]);
    if (code && code !== '0x' && balance > 0n) return address;
  }
  return null;
}

/** A wallet (not a contract) that still holds the token, from the explorer's latest transfers (HyperEVM with an Etherscan key). */
async function explorerHolderWallet(chainId: number, token: string): Promise<string | null> {
  for (const wallet of (await recentTransferAddresses(chainId, token)).filter((value) => !BURN_ADDRESS.test(value)).slice(0, 10)) {
    const [code, balance] = await Promise.all([
      rpc<string>(chainId, 'eth_getCode', [wallet, 'latest']).catch(() => '0x?'),
      balanceOf(chainId, token, wallet).catch(() => 0n),
    ]);
    if (code === '0x' && balance > 0n) return wallet;
  }
  return null;
}

// ---------- Selectors of owner-controlled powers ----------
const sel = (signatures: string[]) => signatures.map((signature) => toFunctionSelector(signature).slice(2));
const MINT = sel(['mint(address,uint256)', 'mint(uint256)', 'mintTo(address,uint256)', '_mint(address,uint256)']);
const PAUSE = sel(['pause()', 'setPaused(bool)', 'pauseTrading()']);
const BLACKLIST = sel(['blacklist(address)', 'addToBlacklist(address)', 'setBlacklist(address,bool)', 'setBlacklisted(address,bool)',
  'updateBlacklist(address,bool)', 'blacklistAddress(address,bool)', 'addBot(address)', 'setBots(address[],bool)', 'blockBots(address[])', 'setBot(address,bool)']);
const SET_BALANCE = sel(['setBalance(address,uint256)', 'setBalances(address[],uint256[])']);
const hasAny = (code: string, selectors: string[]) => selectors.some((selector) => code.includes(`63${selector}`));

export type EvmPool = { dexId: string; pairAddress: string; liquidityUsd: number | null };
export type EvmEvidence = { data: Record<string, unknown>; liquidityVenue: string | null; sources: string[] };

export async function loadEvmEvidence(chainId: number, token: string, pools: EvmPool[]): Promise<EvmEvidence | null> {
  if (!rpcUrls(chainId).length) return null;
  const tokenCode = (await rpc<string>(chainId, 'eth_getCode', [token, 'latest'])).toLowerCase();
  if (!tokenCode || tokenCode === '0x') return null;

  const [implementationSlot, owner, tokenInfo, addressInfo] = await Promise.all([
    rpc<string>(chainId, 'eth_getStorageAt', [token, EIP1967_IMPLEMENTATION_SLOT, 'latest']).catch(() => null),
    ownerOf(chainId, token),
    blockscout<{ total_supply?: string; holders_count?: string }>(chainId, `/tokens/${token}`),
    blockscout<{ is_verified?: boolean; implementations?: Array<{ address_hash?: string }> }>(chainId, `/addresses/${token}`),
  ]);
  const data: Record<string, unknown> = {};
  const sources = ['PicoSwap on-chain checks'];

  // Upgradeability: an EIP-1967 proxy can change its logic; an EIP-1167 clone cannot.
  const upgradeable = Boolean(asAddress(implementationSlot) && asAddress(implementationSlot) !== ZERO);
  data.is_proxy = upgradeable ? '1' : '0';
  data.contract_upgradeable = upgradeable ? '1' : '0';
  let logic = tokenCode;
  const cloneTarget = tokenCode.startsWith(`0x${EIP1167_PREFIX}`) ? `0x${tokenCode.slice(2 + EIP1167_PREFIX.length, 2 + EIP1167_PREFIX.length + 40)}` : null;
  const logicAddress = upgradeable ? asAddress(implementationSlot) : cloneTarget;
  if (logicAddress) logic = (await rpc<string>(chainId, 'eth_getCode', [logicAddress, 'latest']).catch(() => tokenCode)).toLowerCase();

  // Owner powers count only while someone can still use them.
  const renounced = owner !== null && BURN_ADDRESS.test(owner);
  const controlled = upgradeable || (owner !== null && !renounced);
  const power = (selectors: string[]) => !hasAny(logic, selectors) ? '0' : controlled ? '1' : null;
  const mintable = power(MINT); if (mintable !== null) data.is_mintable = mintable;
  const pausable = power(PAUSE); if (pausable !== null) data.transfer_pausable = pausable;
  const blacklist = power(BLACKLIST); if (blacklist !== null) data.is_blacklisted = blacklist;
  const setBalance = power(SET_BALANCE); if (setBalance !== null) data.owner_change_balance = setBalance;

  if (addressInfo) {
    sources.push('Blockscout');
    if (typeof addressInfo.is_verified === 'boolean') data.is_open_source = addressInfo.is_verified ? '1' : '0';
  }

  // Holders (wallet vs contract) from the explorer.
  const totalSupply = tokenInfo?.total_supply ? BigInt(tokenInfo.total_supply) : null;
  const holders = await holderRecords(chainId, token, totalSupply);
  if (holders?.length) data.holders = holders;
  if (tokenInfo?.holders_count && Number.isFinite(Number(tokenInfo.holders_count))) data.holder_count = tokenInfo.holders_count;

  // Chains without Blockscout: Elyscan (Elysium) or Etherscan (HyperEVM) fill verification and holder share.
  if (!addressInfo && !holders?.length) {
    const explorer = await loadExplorerEvidence(chainId, token).catch(() => null);
    if (explorer) {
      sources.push(explorer.source);
      if (explorer.verified !== null) data.is_open_source = explorer.verified ? '1' : '0';
      if (explorer.top10Rate !== null) { data.top10_holder_rate = explorer.top10Rate; data.top10_source = 'explorer'; }
      if (explorer.holderCount !== null) data.holder_count = String(explorer.holderCount);
    }
  }

  // Main pool: V2/V3 pools have an address; Uniswap V4 pools are a 32-byte id inside the PoolManager.
  const mainPool = [...pools].sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))[0];
  const poolAddress = mainPool && /^0x[0-9a-fA-F]{40}$/.test(mainPool.pairAddress) ? mainPool.pairAddress : null;
  let liquidityVenue: string | null = mainPool && !poolAddress ? 'Uniswap V4 pool' : null;
  if (poolAddress) {
    // A V2-style pair is itself the LP token; anything else (V3-style) holds liquidity as positions.
    const lpSupply = await call(chainId, poolAddress, '0x18160ddd').then((value) => BigInt(value.slice(0, 66))).catch(() => null);
    const isV2 = await call(chainId, poolAddress, '0x0902f1ac').then((value) => value.length >= 130).catch(() => false);
    if (isV2 && lpSupply) {
      const lpHolders = await holderRecords(chainId, poolAddress, lpSupply);
      if (lpHolders?.length) data.lp_holders = lpHolders;
    } else if (!isV2) {
      liquidityVenue = 'concentrated-liquidity pool';
    }
  }

  // The pool the simulated trades go through: the pair itself, or for a Uniswap V4 pool, the PoolManager.
  const tradePool = poolAddress ?? (mainPool ? await v4PoolManager(chainId, token).catch(() => null) : null);

  // Sell simulation: a real wallet holder transfers into the pool (what a sell does). Full balance first, then a tenth.
  const holderWallet = holders?.find((holder) => holder.is_contract === '0' && !BURN_ADDRESS.test(holder.address))?.address
    ?? await recentHolderWallet(chainId, token).catch(() => null)
    ?? await explorerHolderWallet(chainId, token).catch(() => null);
  if (holderWallet) {
    const balance = await balanceOf(chainId, token, holderWallet).catch(() => 0n);
    if (balance > 0n) {
      const recipient = tradePool ?? SIM_RECIPIENT;
      const full = await simulateTransfer(chainId, token, holderWallet, recipient, balance);
      const partialAmount = balance / 10n || balance;
      const partial = full.ok ? full : await simulateTransfer(chainId, token, holderWallet, recipient, partialAmount);
      const measured = full.ok ? { amount: balance, received: full.received } : { amount: partialAmount, received: partial.received };
      if (!full.ok && !partial.ok) {
        data.is_honeypot = '1';
      } else if (tradePool) {
        data.is_honeypot = '0';
        data.cannot_sell_all = full.ok ? '0' : '1';
        // If the pool received more than was sent, the token sold its own fees mid-transfer; tax can't be read.
        if (measured.received <= measured.amount) {
          data.sell_tax = String(Number(((measured.amount - measured.received) * 10_000n) / measured.amount) / 10_000);
        }
      }
    }
  }

  // Buy simulation: the pool transfers tokens out to a fresh wallet (what a buy does).
  if (tradePool) {
    const poolBalance = await balanceOf(chainId, token, tradePool).catch(() => 0n);
    const amount = poolBalance / 1_000n;
    if (amount > 0n) {
      const buy = await simulateTransfer(chainId, token, tradePool, SIM_RECIPIENT, amount);
      data.cannot_buy = buy.ok ? '0' : '1';
      if (buy.ok && buy.received <= amount) data.buy_tax = String(Number(((amount - buy.received) * 10_000n) / amount) / 10_000);
    }
  }

  return { data, liquidityVenue, sources };
}
