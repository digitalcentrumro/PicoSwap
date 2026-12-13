import { forwardRef, useCallback, useEffect, useEffectEvent, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { SwapWidget, type LinkedWallet, type Token as RelayToken } from '@relayprotocol/relay-kit-ui';
import type { Execute, RelayChain } from '@relayprotocol/relay-sdk';
import { adaptViemWallet } from '@relayprotocol/relay-sdk';
import { useWalletClient } from 'wagmi';
import { RELAY_SOLANA_CHAIN_ID as SOLANA_CHAIN_ID, relayChainLabel, useRelayNetworks, useWalletSession } from './Web3Providers';
import { RELAY_BITCOIN_CHAIN_ID, RELAY_CHAIN_BY_ID } from '../lib/chain-registry';
import type { IntentSide, SwapIntent } from '../lib/swap-intent';
import SwapTracker, { isTerminalSwapStatus } from './SwapTracker';
import MobileSheet from './MobileSheet';
import { usePhone } from '../lib/use-phone';
import { trackRelayEvent } from '../lib/analytics';
import { looksLikePicoToken } from '../lib/no-token';
import { useToast, toast } from './ToastProvider';
import { markSwapStart, publishQuote } from '../lib/quote-store';
import { DESTINATION_ONLY_CHAIN_IDS } from '../lib/chain-registry';
import { useRelayWidgetA11y } from '../lib/relay-widget-a11y';
import { playSound } from '../lib/sound';

// The swap button's label when no wallet is connected, read by our Relay Kit patch (scripts/patch-relay-empty-amount.mjs).
// Set here, next to the widget: it used to live in lib/wallet-mode.ts, which the browser no longer loads, so the button
// had fallen back to Relay's "Sign in" (wallet model v3: PicoSwap has no sign-in, only Connect).
if (typeof window !== 'undefined') (globalThis as { __picoConnectLabel?: string }).__picoConnectLabel = 'Connect';

const DEFAULT_SOL: RelayToken = {
  chainId: SOLANA_CHAIN_ID,
  address: '11111111111111111111111111111111',
  name: 'Solana',
  symbol: 'SOL',
  decimals: 9,
  logoURI: 'https://cdn.jsdelivr.net/gh/trustwallet/assets@master/blockchains/solana/info/logo.png',
};
/** Bitcoin's default partner: USDC on Ethereum (Bitcoin has no stablecoin of its own). */
const USDC_ETHEREUM: RelayToken = {
  chainId: 1,
  address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
  name: 'USD Coin',
  symbol: 'USDC',
  decimals: 6,
  logoURI: 'https://cdn.jsdelivr.net/gh/trustwallet/assets@master/blockchains/ethereum/assets/0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48/logo.png',
  verified: true,
};
const DEFAULT_USDC: RelayToken = {
  chainId: SOLANA_CHAIN_ID,
  address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  name: 'USD Coin',
  symbol: 'USDC',
  decimals: 6,
  logoURI: 'https://cdn.jsdelivr.net/gh/trustwallet/assets@master/blockchains/solana/assets/EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v/logo.png',
  verified: true,
};

/** Chains whose own coin isn't the natural thing to sell: Arc's gas coin is USDC, so its default pair is WETH → USDC. */
const CHAIN_DEFAULT_SELL_TOKENS: Record<number, RelayToken> = {
  5042: {
    chainId: 5042,
    address: '0x128cC466B61f542da60c70e3aA11c10e19B84EDB',
    name: 'Wrapped Ether',
    symbol: 'WETH',
    decimals: 18,
    logoURI: 'https://coin-images.coingecko.com/coins/images/2518/large/weth.png',
    verified: true,
  },
};

const CHAIN_DEFAULT_BUY_TOKENS: Record<number, Pick<RelayToken, 'address' | 'name' | 'symbol' | 'decimals'> & { logoURI?: string }> = {
  // Robinhood Chain's dollar is USDG (Global Dollar, verified by Relay; not in its featured list).
  4663: {
    address: '0x5fc5360d0400a0fd4f2af552add042d716f1d168',
    name: 'Global Dollar',
    symbol: 'USDG',
    decimals: 6,
    logoURI: 'https://assets.coingecko.com/coins/images/51281/standard/GDN_USDG_Token_200x200.png',
  },
  // Soneium's main dollar is bridged USDC.e (Relay lists no native USDC there).
  1868: {
    address: '0xbA9986D2381edf1DA03B0B9c1f8b00dc4AacC369',
    name: 'Bridged USDC (Soneium)',
    symbol: 'USDC.e',
    decimals: 6,
  },
  324: {
    address: '0x1d17CBcF0D6D143135aE902365D2E5e2A16538D4',
    name: 'USDC',
    symbol: 'USDC',
    decimals: 6,
  },
  534352: {
    address: '0x06eFdBFf2a14a7c8E15944D1F4A48F9F95F663A4',
    name: 'USDC',
    symbol: 'USDC',
    decimals: 6,
  },
  4326: {
    address: '0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb',
    name: 'Tether USD',
    symbol: 'USDT',
    decimals: 6,
  },
  9745: {
    address: '0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb',
    name: 'Tether USD0',
    symbol: 'USDT0',
    decimals: 6,
  },
};

// Default "Starred" chains in Relay's chain picker (Solana, Ethereum, Base, Arbitrum, BNB, Bitcoin).
const DEFAULT_STARRED_CHAIN_IDS = [792703809, 1, 8453, 42161, 56, 8253038];
const STARRED_RESET_KEY = 'picoswap:starred-chains-reset:v1';

/** Earlier builds starred every chain in Relay's picker; reset that once so the curated defaults apply. */
function resetOverStarredChains() {
  try {
    if (window.localStorage.getItem(STARRED_RESET_KEY)) return;
    const raw = window.localStorage.getItem('relayUiKitData');
    const data = raw ? JSON.parse(raw) as { starredChainIds?: number[] } : null;
    if (data && Array.isArray(data.starredChainIds) && data.starredChainIds.length > DEFAULT_STARRED_CHAIN_IDS.length) {
      delete data.starredChainIds;
      window.localStorage.setItem('relayUiKitData', JSON.stringify(data));
    }
    window.localStorage.setItem(STARRED_RESET_KEY, '1');
  } catch { /* Storage unavailable: Relay keeps its own defaults. */ }
}
if (typeof window !== 'undefined') resetOverStarredChains();

const SLIPPAGE_STORAGE_KEY = 'picoswap:relay-slippage-bps';
const LEGACY_SLIPPAGE_STORAGE_KEY = 'solflux:relay-slippage-bps';

/** A token named in a sentence, on its chain: the chain's own coin by symbol, else Relay's verified token by symbol or address. */
async function intentToken(chain: RelayChain, side: IntentSide): Promise<RelayToken | null> {
  const native = chain.currency;
  if (!side.address && side.symbol && native?.symbol && side.symbol.toUpperCase() === native.symbol.toUpperCase()) {
    return { chainId: chain.id, address: native.address ?? '0x0000000000000000000000000000000000000000', name: native.name ?? native.symbol, symbol: native.symbol, decimals: native.decimals ?? 18, logoURI: chain.iconUrl ?? '', verified: true };
  }
  try {
    const response = await fetch('/api/relay/currencies/v2', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chainIds: [chain.id], ...(side.address ? { address: side.address } : { term: side.symbol }), limit: 20 }),
    });
    if (!response.ok) return null;
    const rows = await response.json() as Array<{ chainId: number; address: string; symbol: string; name: string; decimals: number; metadata?: { logoURI?: string; verified?: boolean } }>;
    const want = side.symbol?.toUpperCase();
    const row = rows.find((item) => item.chainId === chain.id && (side.address ? item.address.toLowerCase() === side.address.toLowerCase() : item.symbol.toUpperCase() === want && item.metadata?.verified))
      ?? rows.find((item) => item.chainId === chain.id && (side.address || item.symbol.toUpperCase() === want));
    return row ? { chainId: chain.id, address: row.address, name: row.name, symbol: row.symbol, decimals: row.decimals, logoURI: row.metadata?.logoURI ?? '', verified: Boolean(row.metadata?.verified) } : null;
  } catch { return null; }
}

function defaultPair(chain: RelayChain) {
  const native = chain.currency;
  const configuredBuyToken = CHAIN_DEFAULT_BUY_TOKENS[chain.id];
  const featuredStablecoin = configuredBuyToken
    ? chain.featuredTokens?.find((token) => token.address?.toLowerCase() === configuredBuyToken.address.toLowerCase())
    : chain.featuredTokens?.find((token) => token.symbol === 'USDC' || token.symbol === 'USDG');
  // Every Relay network (owner, 4 Dec): when Relay's chain entry lists no dollar, use the Relay-verified one saved by
  // scripts/sync-relay-chains.mjs.
  const saved = RELAY_CHAIN_BY_ID.get(chain.id);
  const savedStable = saved?.stable ?? undefined;
  const stablecoin = configuredBuyToken ?? featuredStablecoin ?? savedStable;
  const stablecoinLogo = featuredStablecoin?.metadata?.logoURI ?? configuredBuyToken?.logoURI ?? savedStable?.logo ?? DEFAULT_USDC.logoURI;
  // A network whose gas coin is itself a dollar (Gnosis xDAI, Tempo, Stable) sells its ETH instead, so the pair isn't
  // a dollar for a dollar.
  const dollarGas = /USD|DAI/i.test(native?.symbol ?? '');
  const featured = dollarGas ? chain.featuredTokens?.find((token) => /^W?ETH$/i.test(token.symbol ?? '') && token.address) : undefined;
  const featuredEth = featured ?? (dollarGas && saved?.eth ? { ...saved.eth, metadata: { logoURI: saved.eth.logo ?? undefined } } : undefined);
  return {
    sell: chain.id === SOLANA_CHAIN_ID ? DEFAULT_SOL : CHAIN_DEFAULT_SELL_TOKENS[chain.id] ?? (featuredEth ? {
      chainId: chain.id,
      address: featuredEth.address!,
      name: featuredEth.name ?? featuredEth.symbol ?? 'Ether',
      symbol: featuredEth.symbol ?? 'WETH',
      decimals: featuredEth.decimals ?? 18,
      logoURI: featuredEth.metadata?.logoURI ?? '',
      verified: true,
    } : undefined) ?? {
      chainId: chain.id,
      address: native?.address ?? '0x0000000000000000000000000000000000000000',
      name: native?.name ?? chain.displayName,
      symbol: native?.symbol ?? 'ETH',
      decimals: native?.decimals ?? 18,
      logoURI: chain.featuredTokens?.find((token) => token.address === native?.address)?.metadata?.logoURI ?? chain.iconUrl ?? '',
      verified: true,
    },
    buy: stablecoin?.address && stablecoin.address.toLowerCase() !== native?.address?.toLowerCase() ? {
      chainId: chain.id,
      address: stablecoin.address,
      name: stablecoin.name ?? stablecoin.symbol ?? 'USD Coin',
      symbol: stablecoin.symbol ?? 'USDC',
      decimals: stablecoin.decimals ?? 6,
      logoURI: stablecoinLogo,
      verified: true,
    } : chain.id === SOLANA_CHAIN_ID ? DEFAULT_USDC : undefined,
  };
}

export type RelaySwapRecord = {
  date: string;
  inputToken: string;
  inputAmount: string;
  outputToken: string;
  outputAmount: string;
  signature: string;
  /** Relay's request id: the record's key for gasless swaps, which have no transaction of the user's. */
  requestId?: string;
  chainId: number;
  outputChainId?: number;
  walletAddress?: string;
  inputMints?: string[];
  outputMints?: string[];
};

type RelayProgressStatus = 'waiting' | 'depositing' | 'pending' | 'submitted' | 'success' | 'failure' | 'refund' | 'unknown';
type RelayProgressItem = {
  requestId: string;
  walletAddress?: string;
  inputLabel?: string;
  outputLabel?: string;
  originChainId?: number;
  destinationChainId?: number;
  status: RelayProgressStatus;
  note?: string;
  txHashes: Array<{ txHash: string; chainId: number }>;
  startedAt: string;
  updatedAt: string;
};

const RELAY_PROGRESS_STORAGE_KEY = 'picoswap:relay-progress:v1';
const RELAY_PROGRESS_STATUSES: RelayProgressStatus[] = ['waiting', 'depositing', 'pending', 'submitted', 'success', 'failure', 'refund', 'unknown'];

function relayProgressStatus(value: unknown): RelayProgressStatus {
  const normalized = String(value || '').toLowerCase();
  return RELAY_PROGRESS_STATUSES.includes(normalized as RelayProgressStatus) ? normalized as RelayProgressStatus : 'unknown';
}

/** Waiting for a wallet confirmation for over 10 minutes with no transaction sent: the swap was never submitted. */
function isAbandonedSwap(item: RelayProgressItem, now: number) {
  return item.status === 'waiting' && !item.txHashes.length && now - Date.parse(item.startedAt) > 10 * 60_000;
}

/** Each swap form keeps its own list of swaps in flight (the Recent Runners form uses its own scope), so two forms never
 *  resume, poll or record the same swap twice. */
const progressKey = (scope?: string) => (scope ? `${RELAY_PROGRESS_STORAGE_KEY}:${scope}` : RELAY_PROGRESS_STORAGE_KEY);

function readRelayProgress(scope?: string): RelayProgressItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(progressKey(scope)) || '[]');
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed.flatMap((item): RelayProgressItem[] => {
      if (!item || typeof item !== 'object' || typeof item.requestId !== 'string' || !item.requestId
        || typeof item.startedAt !== 'string' || !Number.isFinite(Date.parse(item.startedAt))
        || now - Date.parse(item.startedAt) >= 30 * 86_400_000
        || !RELAY_PROGRESS_STATUSES.includes(item.status)) return [];
      const txHashes = Array.isArray(item.txHashes) ? item.txHashes.filter((value: unknown): value is { txHash: string; chainId: number } => {
        if (!value || typeof value !== 'object') return false;
        const hash = value as { txHash?: unknown; chainId?: unknown };
        return typeof hash.txHash === 'string' && Number.isFinite(Number(hash.chainId)) && Number(hash.chainId) > 0;
      }) : [];
      return [{
        requestId: item.requestId,
        walletAddress: typeof item.walletAddress === 'string' ? item.walletAddress : undefined,
        inputLabel: typeof item.inputLabel === 'string' ? item.inputLabel : undefined,
        outputLabel: typeof item.outputLabel === 'string' ? item.outputLabel : undefined,
        originChainId: Number(item.originChainId) || undefined,
        destinationChainId: Number(item.destinationChainId) || undefined,
        status: relayProgressStatus(item.status),
        note: typeof item.note === 'string' ? item.note : undefined,
        txHashes: txHashes.map((hash: { txHash: string; chainId: number }) => ({ txHash: hash.txHash, chainId: Number(hash.chainId) })),
        startedAt: item.startedAt,
        updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : item.startedAt,
      }];
    }).slice(0, 10);
  } catch {
    return [];
  }
}

function relayRequestId(result?: Execute | null) {
  // Relay Kit normalizes quote/v3 steps and copies the quote's top-level requestId onto each step.
  return result?.steps.find((step) => typeof step.requestId === 'string' && step.requestId)?.requestId || result?.requestId;
}

function relayStepHashes(result?: Execute | null) {
  return (result?.steps || []).flatMap((step) => (step.items || []).flatMap((item) => item.txHashes || []))
    .map(({ txHash, chainId }) => ({ txHash, chainId }));
}

type RelayIntentStatus = {
  status?: RelayProgressStatus;
  originChainId?: number;
  destinationChainId?: number;
  inTxHashes?: string[];
  txHashes?: string[];
  updatedAt?: number;
  refundFailReason?: string | null;
};

type RelaySwapPanelProps = {
  readyToTrade: boolean;
  checkingProviders: boolean;
  providerCheckFailed: boolean;
  missingSetup: string[];
  onConnectWallet: () => void;
  /** Called right before the swap form opens the wallet picker, so connecting here also signs in (joins Rewards). */
  onBeforeConnect?: () => void;
  onSelectedChainChange: (chainId: number) => void;
  onSwapSuccess: (record: RelaySwapRecord) => void;
  onSwapFailure: (message: string, kind: 'error' | 'info') => void;
  preselectedToken?: { mint: string; symbol: string; name: string; decimals: number | null; imageUrl?: string; chainId?: number } | null;
  /** True while a swap is still in flight (its progress card and status checks must keep running). */
  onInFlightChange?: (busy: boolean) => void;
  /** Reports the pair in the form whenever it changes (the desktop frame charts it beside the form). */
  onPairChange?: (pair: SwapPair) => void;
  /** The Swap site's desktop ticket (SwapHome.tsx): one Network control and an icon-only ⚙ instead of the Single chain /
   *  Cross-chain tabs and network list; starts on USDC → SOL (Buy), and a network picked starts on its stablecoin. */
  compact?: boolean;
  networkInHeading?: boolean;
  /** Drawn inside Relay's form right above the swap button, with the live quote (Relay Kit patch "cta slot"). */
  beforeSwapButton?: (state: RelayCtaState) => ReactNode;
  /** A second form on another page (Recent Runners) keeps its own swaps-in-flight list under this name. */
  storageScope?: string;
  /** false: no high-price-impact pop-up (Recent Runners: thin pools would warn on every token browsed; the form still
   *  shows the loss in red under Buy). */
  impactToast?: boolean;
};

/** What Relay's form knows at the swap button (quote/v3 shape, only the fields PicoSwap reads). */
export type RelayCtaQuote = {
  details?: {
    rate?: string | number;
    timeEstimate?: number;
    currencyIn?: { amountUsd?: string; amountFormatted?: string; currency?: { symbol?: string; chainId?: number } };
    currencyOut?: { amountUsd?: string; amountFormatted?: string; currency?: { symbol?: string; chainId?: number } };
  };
  /** quote/v3: charges are negative USD. app = PicoSwap's fee; platform + execution = the router's (Relay's). */
  fees?: { app?: { usd?: string | number }; platform?: { usd?: string | number }; execution?: { usd?: string | number } };
  /** What a sponsor covers per component (positive USD), when the swap is sponsored. */
  feeSponsorship?: { quoted?: { components?: Record<string, { sponsored?: { amountUsd?: string | number } } | undefined> } };
  originGas?: { amountUsd?: string | number };
};
export type RelayCtaState = {
  quote?: RelayCtaQuote;
  isFetchingQuote: boolean;
  error?: unknown;
  timeEstimate?: { time: number; formattedTime: string };
  inputAmount?: string;
  hasInsufficientBalance?: boolean;
};

export type SwapPairToken = { chainId: number; address: string; symbol: string; name: string; logo?: string };
export type SwapPair = { sell?: SwapPairToken; buy?: SwapPairToken };

export type RelaySwapPanelHandle = {
  selectSingleChain: (chainId: number) => void;
  /** Swaps the Sell and Buy tokens (the Swap site's Buy / Sell tabs). False when the pair can't be turned around (a
   *  destination-only chain such as Hyperliquid on the Buy side). */
  flip: () => boolean;
  /** Swap by sentence (AI, owner 4 Dec): fills tokens, network and amount from a parsed sentence for the user to check.
   *  Never quotes or swaps by itself. Resolves false when a token or chain can't be found. */
  applyIntent: (intent: SwapIntent) => Promise<boolean>;
  /** Paste a token address (owner, 4 Dec): the token becomes the Buy side on its own network; the Sell side stays as it
   *  is (a different network makes it a cross-chain swap). False when PicoSwap can't swap on that network. */
  setBuyToken: (token: RelayToken) => boolean;
};

function readSavedSlippage() {
  if (typeof window === 'undefined') return undefined;
  try {
    const saved = window.localStorage.getItem(SLIPPAGE_STORAGE_KEY) ?? window.localStorage.getItem(LEGACY_SLIPPAGE_STORAGE_KEY);
    window.localStorage.removeItem(LEGACY_SLIPPAGE_STORAGE_KEY);
    return saved && /^\d{1,5}$/.test(saved) ? saved : undefined;
  } catch {
    return undefined;
  }
}

function queryKeyContainsWallet(value: unknown, address: string): boolean {
  if (typeof value === 'string') return value.toLowerCase() === address.toLowerCase();
  if (Array.isArray(value)) return value.some((item) => queryKeyContainsWallet(item, address));
  if (value && typeof value === 'object') return Object.values(value as Record<string, unknown>).some((item) => queryKeyContainsWallet(item, address));
  return false;
}

type SolanaBalanceAccount = {
  account?: {
    data?: {
      parsed?: {
        info?: { tokenAmount?: { amount?: string } };
      };
    };
  };
};

async function refreshSolanaTokenBalance(
  queryClient: ReturnType<typeof useQueryClient>,
  chains: RelayChain[],
  walletAddress: string,
  token: { chainId?: number; address?: string },
) {
  const chain = chains.find((item) => item.id === token.chainId && item.vmType === 'svm');
  if (!chain?.httpRpcUrl || !token.address) return;
  const isNative = token.address === '11111111111111111111111111111111';
  const params = isNative
    ? [walletAddress, { commitment: 'confirmed' }]
    : [walletAddress, { mint: token.address }, { encoding: 'jsonParsed', commitment: 'confirmed' }];
  const response = await fetch(chain.httpRpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 'post-swap-balance', method: isNative ? 'getBalance' : 'getTokenAccountsByOwner', params }),
  });
  if (!response.ok) throw new Error(`Balance RPC returned ${response.status}`);
  const result = await response.json() as {
    error?: { message?: string };
    result?: { value?: number | SolanaBalanceAccount[] };
  };
  if (result.error) throw new Error(result.error.message || 'Balance RPC failed');
  const balance = isNative
    ? BigInt(Number(result.result?.value) || 0)
    : (result.result?.value as SolanaBalanceAccount[] | undefined || [])
      .reduce((sum, account) => sum + BigInt(account.account?.data?.parsed?.info?.tokenAmount?.amount || '0'), 0n);
  queryClient.setQueryData(['useSolanaBalance', walletAddress, token.address, chain.httpRpcUrl], { balance });
}

function normalizeSwapError(error: unknown): { message: string; kind: 'error' | 'info'; cancelled?: boolean } {
  let message = typeof error === 'string' ? error : error instanceof Error ? error.message : '';
  if (!message && error && typeof error === 'object' && 'message' in error) message = String((error as { message?: unknown }).message ?? '');
  try {
    const parsed = JSON.parse(message);
    if (parsed && typeof parsed === 'object') message = String(parsed.message || parsed.cause?.message || message);
  } catch { /* Relay may pass a plain message instead of JSON. */ }
  const normalized = message.toLowerCase();
  if (/cancel|reject|4001|user denied|action_rejected/.test(normalized)) return { message: 'Swap cancelled. Nothing was sent.', kind: 'info', cancelled: true };
  if (/blockheight|expired|confirmation timeout/.test(normalized)) return { message: `This swap is taking longer than usual. Check Activity before trying again.`, kind: 'info' };
  // Bitcoin can't spend coins before their first confirmation (about 10 minutes): e.g. BTC that just arrived from a swap.
  if (/no utxos? available|utxo/.test(normalized)) return { message: 'Your Bitcoin isn’t ready to spend yet. Try again in about 10 minutes.', kind: 'info' };
  if (/insufficient funds|insufficient balance|not enough/.test(normalized)) return { message: 'Not enough balance for this swap and the network fee.', kind: 'error' };
  if (/slippage|price impact|minimum output/.test(normalized)) return { message: 'The price moved. Get a new quote and try again.', kind: 'error' };
  return { message: `Swap didn’t go through. Check Activity before trying again.`, kind: 'error' };
}

type SlippageSettingsProps = {
  value: string | undefined;
  onChange: (value: string | undefined) => void;
};

function slippagePercent(value: string | undefined) {
  return value === undefined ? '' : (Number(value) / 100).toString();
}

function SlippageSettings({ value, onChange }: SlippageSettingsProps) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'auto' | 'custom'>(value === undefined ? 'auto' : 'custom');
  const [draft, setDraft] = useState(() => slippagePercent(value));
  const [validationMessage, setValidationMessage] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const isPhone = usePhone();

  const commitDraft = useCallback(() => {
    if (mode !== 'custom') return true;
    if (!draft.trim()) {
      setValidationMessage('Enter a value or select Auto.');
      return false;
    }
    const percent = Number(draft);
    if (!Number.isFinite(percent) || percent < 0.01 || percent > 100) {
      setValidationMessage('Use a value from 0.01% to 100%.');
      return false;
    }
    setValidationMessage('');
    onChange(String(Math.round(percent * 100)));
    return true;
  }, [draft, mode, onChange]);
  const closeSheet = useCallback(() => { if (commitDraft()) setOpen(false); }, [commitDraft]);
  const commitDraftAndClose = useEffectEvent(() => {
    if (commitDraft()) setOpen(false);
  });

  useEffect(() => {
    if (!open) return;
    const handleOutsidePointer = (event: PointerEvent) => {
      if ((event.target as Element | null)?.closest?.('.mobile-sheet-layer')) return;
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        commitDraftAndClose();
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') commitDraftAndClose();
    };
    document.addEventListener('pointerdown', handleOutsidePointer);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointer);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  const selectAuto = () => {
    setMode('auto');
    setDraft('');
    setValidationMessage('');
    onChange(undefined);
  };

  const selectPreset = (percent: string) => {
    setMode('custom');
    setDraft(percent);
    setValidationMessage('');
    onChange(String(Math.round(Number(percent) * 100)));
  };

  const toggleSettings = () => {
    if (open) {
      if (commitDraft()) setOpen(false);
      return;
    }
    setMode(value === undefined ? 'auto' : 'custom');
    setDraft(slippagePercent(value));
    setValidationMessage('');
    setOpen(true);
  };

  return (
    <div className="swap-settings" ref={rootRef}>
      <button
        type="button"
        className="swap-settings-trigger"
        aria-expanded={open}
        aria-controls="swap-settings-popover"
        aria-label={`Slippage: ${value === undefined ? 'Auto' : `${slippagePercent(value)}%`}`}
        title={`Slippage: ${value === undefined ? 'Auto' : `${slippagePercent(value)}%`}`}
        onClick={toggleSettings}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden="true">
          <path d="M12 8.25a3.75 3.75 0 1 0 0 7.5 3.75 3.75 0 0 0 0-7.5Z" stroke="currentColor" strokeWidth="1.7" />
          <path d="m19.1 13.5 1.15.9-1.2 2.08-1.4-.55a7.5 7.5 0 0 1-1.55.9l-.25 1.48h-2.4l-.3-1.45a7.4 7.4 0 0 1-1.65-.65l-1.3.7-1.45-1.7.9-1.15a7.2 7.2 0 0 1-.15-1.8l-1.2-.9 1.2-2.08 1.4.55a7.5 7.5 0 0 1 1.55-.9l.25-1.48h2.4l.3 1.45a7.4 7.4 0 0 1 1.65.65l1.3-.7 1.45 1.7-.9 1.15c.2.6.25 1.2.15 1.8Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
        <span>Slippage</span>
        <span className="swap-settings-current">{value === undefined ? 'Auto' : `${slippagePercent(value)}%`}</span>
      </button>

      {open && !isPhone && (
        <div className="swap-settings-popover" id="swap-settings-popover" role="region" aria-label="Slippage settings">
          <div className="swap-settings-heading">
            <div>
              <strong>Slippage</strong>
              <span>The most the price may move before your swap stops.</span>
            </div>
            <button type="button" className="swap-settings-close" aria-label="Close settings" onClick={() => { if (commitDraft()) setOpen(false); }}>×</button>
          </div>

          <div className="swap-slippage-modes" role="group" aria-label="Slippage mode">
            <button type="button" aria-pressed={mode === 'auto'} onClick={selectAuto}>Auto</button>
            <button type="button" aria-pressed={mode === 'custom'} onClick={() => setMode('custom')}>Custom</button>
          </div>

          {mode === 'auto' ? (
            <p className="swap-settings-help">Set automatically for each quote.</p>
          ) : (
            <>
              <label className="swap-slippage-label" htmlFor="swap-slippage-input">Maximum slippage</label>
              <div className="swap-slippage-input-wrap">
                <input
                  id="swap-slippage-input"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={draft}
                  placeholder="e.g. 0.5"
                  aria-describedby="swap-slippage-hint"
                  onChange={(event) => {
                    const next = event.target.value;
                    if (/^\d{0,3}(?:\.\d{0,2})?$/.test(next) && (next === '' || Number(next) <= 100)) {
                      setDraft(next);
                      setValidationMessage('');
                    }
                  }}
                  onBlur={commitDraft}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      commitDraft();
                      event.currentTarget.blur();
                    }
                  }}
                />
                <span>%</span>
              </div>
              <p className="swap-settings-help" id="swap-slippage-hint">From 0.01% to 100%. Applies right away.</p>
              {validationMessage && <p className="swap-settings-validation" role="alert">{validationMessage}</p>}
              <div className="swap-slippage-presets" role="group" aria-label="Slippage presets">
                {['0.1', '0.5', '1', '2'].map((percent) => (
                  <button key={percent} type="button" aria-pressed={value === String(Math.round(Number(percent) * 100))} onClick={() => selectPreset(percent)}>{percent}%</button>
                ))}
              </div>
            </>
          )}
        </div>
      )}
      {/* Phones: the same settings in a sheet that slides up from the bottom. */}
      {open && isPhone && (
        <MobileSheet title="Slippage" className="slip-sheet" onClose={closeSheet}>
          <p className="swap-settings-help">The most the price may move before your swap stops.</p>
          <div className="swap-slippage-modes" role="group" aria-label="Slippage mode">
            <button type="button" aria-pressed={mode === 'auto'} onClick={selectAuto}>Auto</button>
            <button type="button" aria-pressed={mode === 'custom'} onClick={() => setMode('custom')}>Custom</button>
          </div>

          {mode === 'auto' ? (
            <p className="swap-settings-help">Set automatically for each quote.</p>
          ) : (
            <>
              <label className="swap-slippage-label" htmlFor="swap-slippage-input">Maximum slippage</label>
              <div className="swap-slippage-input-wrap">
                <input
                  id="swap-slippage-input"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={draft}
                  placeholder="e.g. 0.5"
                  aria-describedby="swap-slippage-hint"
                  onChange={(event) => {
                    const next = event.target.value;
                    if (/^\d{0,3}(?:\.\d{0,2})?$/.test(next) && (next === '' || Number(next) <= 100)) {
                      setDraft(next);
                      setValidationMessage('');
                    }
                  }}
                  onBlur={commitDraft}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      commitDraft();
                      event.currentTarget.blur();
                    }
                  }}
                />
                <span>%</span>
              </div>
              <p className="swap-settings-help" id="swap-slippage-hint">From 0.01% to 100%. Applies right away.</p>
              {validationMessage && <p className="swap-settings-validation" role="alert">{validationMessage}</p>}
              <div className="swap-slippage-presets" role="group" aria-label="Slippage presets">
                {['0.1', '0.5', '1', '2'].map((percent) => (
                  <button key={percent} type="button" aria-pressed={value === String(Math.round(Number(percent) * 100))} onClick={() => selectPreset(percent)}>{percent}%</button>
                ))}
              </div>
            </>
          )}
        </MobileSheet>
      )}
    </div>
  );
}

/** Bitcoin swaps only against majors and stablecoins, on any chain. */
const BITCOIN_PAIR_SYMBOLS = new Set([
  'BTC', 'WBTC', 'CBBTC', 'TBTC', 'BTCB', 'LBTC', 'ETH', 'WETH', 'SOL', 'WSOL', 'BNB', 'WBNB', 'AVAX', 'WAVAX', 'POL', 'WPOL', 'MATIC', 'HYPE', 'WHYPE',
  'USDC', 'USDT', 'DAI', 'USDE', 'USDS', 'PYUSD', 'FDUSD', 'USD1', 'USDT0', 'USDC.E', 'USDBC', 'USDH',
]);
const BITCOIN_PAIR_RULE = 'Bitcoin only swaps with major coins (ETH, SOL, BNB…) or stablecoins (USDC, USDT…).';
function bitcoinPairAllowed(from?: { chainId: number; symbol: string }, to?: { chainId: number; symbol: string }) {
  if (!from || !to) return true;
  const btcFrom = from.chainId === RELAY_BITCOIN_CHAIN_ID;
  const btcTo = to.chainId === RELAY_BITCOIN_CHAIN_ID;
  if (!btcFrom && !btcTo) return true;
  const other = btcFrom ? to : from;
  return other.chainId === RELAY_BITCOIN_CHAIN_ID || BITCOIN_PAIR_SYMBOLS.has(other.symbol.toUpperCase());
}

/** High price impact: warn once per pair and amount when a quote of $50 or more returns over 5% less in value. */
let lastImpactWarning = '';
function warnPriceImpact(data: Record<string, unknown>) {
  const inUsd = Number(data.amount_in_usd);
  // Gas on arrival is value the user receives too (quote/v3 counts it in fees, not in the Buy amount).
  const outUsd = Number(data.amount_out_usd) + (Number(data.gas_topup_usd) || 0);
  if (!(inUsd >= 50) || !(outUsd > 0)) return;
  const impact = outUsd / inUsd - 1;
  if (impact > -0.05) return;
  const key = `${data.currency_in}:${data.currency_out}:${data.amount_in}`;
  if (key === lastImpactWarning) return;
  lastImpactWarning = key;
  toast(`You’d get ${Math.abs(impact * 100).toFixed(1)}% less ($${outUsd.toFixed(2)} for $${inUsd.toFixed(2)}). Try a smaller amount.`, 'error', 'warning');
}

const ChainIcon = ({ chain }: { chain?: RelayChain }) => {
  const src = chain?.iconUrl ?? chain?.logoUrl;
  return src ? <img className="sh-net-icon" src={src} alt="" onError={(event) => { event.currentTarget.style.visibility = 'hidden'; }} />
    : <span className="sh-net-icon" aria-hidden="true" />;
};

/** The compact ticket's one network control (Swap site home): the chain in use; its list picks a single-chain network
 *  or Cross-chain (any token on any chain, chosen in the token pickers). A flat menu on desktop, a bottom sheet on phones. */
export function NetworkPicker({ chains, current, crossChain = false, onPick, onCrossChain }: {
  chains: RelayChain[]; current?: RelayChain; crossChain?: boolean; onPick: (id: number) => void; onCrossChain?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const isPhone = usePhone();
  useEffect(() => {
    if (!open || isPhone) return;
    const outside = (event: PointerEvent) => { if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [open, isPhone]);
  const close = useCallback(() => setOpen(false), []);
  const showCrossChain = Boolean(onCrossChain) && crossChain;
  const label = showCrossChain ? 'Cross-chain' : current ? relayChainLabel(current) : 'Network';
  const list = (
    <ul className={`sh-net-list${onCrossChain ? '' : ' is-single-chain'}`} role="listbox" aria-label="Network">
      {onCrossChain && <li>
        <button type="button" role="option" aria-selected={crossChain} onClick={() => { onCrossChain(); setOpen(false); }} title="Swap between any two networks (pick them in the token lists)">
          <svg className="sh-net-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3Z" /></svg>
          Cross-chain
        </button>
      </li>}
      {chains.map((chain) => (
        <li key={chain.id}>
          <button type="button" role="option" aria-selected={!crossChain && chain.id === current?.id} onClick={() => { onPick(chain.id); setOpen(false); }}>
            <ChainIcon chain={chain} />{relayChainLabel(chain)}
          </button>
        </li>
      ))}
    </ul>
  );
  return (
    <div className="sh-net" ref={rootRef}>
      <button type="button" className="sh-net-trigger" aria-haspopup="listbox" aria-expanded={open} aria-label={`Network: ${label}`} title={`Network: ${label}`} onClick={() => { playSound('tick'); setOpen((value) => !value); }}>
        {showCrossChain
          ? <svg className="sh-net-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3Z" /></svg>
          : <ChainIcon chain={current} />}
        <span>{label}</span>
        <svg className="sh-net-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && !isPhone && <div className="swap-settings-popover sh-net-pop" role="region" aria-label="Network">{list}</div>}
      {open && isPhone && <MobileSheet title="Network" className="sh-net-sheet" onClose={close}>{list}</MobileSheet>}
    </div>
  );
}

const RelaySwapPanel = forwardRef<RelaySwapPanelHandle, RelaySwapPanelProps>(function RelaySwapPanel({ readyToTrade, checkingProviders, providerCheckFailed, missingSetup, onConnectWallet, onBeforeConnect, onSelectedChainChange, onSwapSuccess, onSwapFailure, preselectedToken, onPairChange, onInFlightChange, compact = false, networkInHeading = compact, beforeSwapButton, storageScope, impactToast = true }, ref) {
  const panelRef = useRef<HTMLElement>(null);
  useRelayWidgetA11y(panelRef);
  const queryClient = useQueryClient();
  const wallet = useWalletSession();
  const notify = useToast();
  const warnedPico = useRef(false);
  const { data: evmWalletClient } = useWalletClient();
  const { chains, loading: loadingNetworks } = useRelayNetworks();
  const [mode, setMode] = useState<'single' | 'multi'>('single');
  const [chainId, setChainId] = useState<number>(SOLANA_CHAIN_ID);
  // The Swap site's ticket starts on buying SOL with USDC (Buy); elsewhere SOL → USDC as before.
  // Every form starts on selling the coin for its stablecoin: SOL → USDC (owner, 4 Dec: never USDC → coin).
  const [fromToken, setFromToken] = useState<RelayToken | undefined>(() => DEFAULT_SOL);
  const [toToken, setToToken] = useState<RelayToken | undefined>(() => DEFAULT_USDC);
  const appliedPreselection = useRef<RelaySwapPanelProps['preselectedToken']>(null);
  /**
   * The Sell amount that goes with a Sell token the app picked (owner, 29 Nov: Recent Runners opened on "10 ETH": the
   * form started on 10 USDC, then the token on screen switched Sell to the chain's coin and the 10 stayed). Set when a
   * token is preselected or a network is picked; applied once Relay shows the new token (same as typing it).
   */
  const pendingAmount = useRef<string | null>(null);
  useEffect(() => {
    if (!preselectedToken || preselectedToken.decimals == null || appliedPreselection.current === preselectedToken) return;
    const buyChainId = preselectedToken.chainId ?? SOLANA_CHAIN_ID;
    const crossChain = DESTINATION_ONLY_CHAIN_IDS.has(buyChainId) || buyChainId === RELAY_BITCOIN_CHAIN_ID;
    const sourceChainId = crossChain ? SOLANA_CHAIN_ID : buyChainId;
    const sourceChain = chains.find((chain) => chain.id === sourceChainId);
    if (!sourceChain) return;

    const buy: RelayToken = {
      chainId: buyChainId, address: preselectedToken.mint, name: preselectedToken.name,
      symbol: preselectedToken.symbol, decimals: preselectedToken.decimals, logoURI: preselectedToken.imageUrl ?? '',
    };
    const base = defaultPair(sourceChain);
    const sell = buyChainId === sourceChainId && base.sell.address.toLowerCase() === buy.address.toLowerCase()
      ? base.buy
      : buyChainId === RELAY_BITCOIN_CHAIN_ID ? USDC_ETHEREUM : base.sell;
    appliedPreselection.current = preselectedToken;
    // No pre-filled amount (owner, 4 Dec): the form waits for the user's own number, so nothing is quoted until then.
    pendingAmount.current = '';
    setMode(crossChain ? 'multi' : 'single');
    setChainId(sell?.chainId ?? sourceChainId);
    setFromToken(sell);
    setToToken(buy);
    onSelectedChainChange(sell?.chainId ?? sourceChainId);
  }, [preselectedToken, chains, onSelectedChainChange]);
  useEffect(() => {
    const value = pendingAmount.current;
    if (value == null) return;
    pendingAmount.current = null;
    const frame = requestAnimationFrame(() => {
      const input = panelRef.current?.querySelector<HTMLInputElement>('#from-token-section input');
      if (!input || input.value === value) return;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    return () => cancelAnimationFrame(frame);
  }, [fromToken]);
  /** Relay's gas top-up on the current quote (part of the Buy side paid out as the destination chain's own coin, so the
   *  wallet can pay gas there): its chain and dollar value, or null. Explained in one line under the form. */
  const [gasTopUp, setGasTopUp] = useState<{ chainId: number; usd: number } | null>(null);
  const [slippageTolerance, setSlippageToleranceValue] = useState<string | undefined>(readSavedSlippage);
  const [relayProgress, setRelayProgress] = useState<RelayProgressItem[]>([]);
  useEffect(() => { onInFlightChange?.(relayProgress.length > 0); }, [relayProgress.length, onInFlightChange]);
  const relayProgressRef = useRef<RelayProgressItem[]>([]);
  const originChainId = fromToken?.chainId ?? chainId;
  useEffect(() => {
    if (!onPairChange) return;
    const lite = (token?: RelayToken): SwapPairToken | undefined => token && { chainId: token.chainId, address: token.address, symbol: token.symbol, name: token.name, logo: token.logoURI };
    onPairChange({ sell: lite(fromToken), buy: lite(toToken) });
  }, [fromToken?.chainId, fromToken?.address, toToken?.chainId, toToken?.address, onPairChange]);
  const lockedChainId = mode === 'single' ? chainId : undefined;
  const available = readyToTrade && chains.length > 0;
  const popularChainIds = useMemo(() => DEFAULT_STARRED_CHAIN_IDS.filter((id) => chains.some((chain) => chain.id === id)), [chains]);

  const commitRelayProgress = useCallback((change: (current: RelayProgressItem[]) => RelayProgressItem[]) => {
    const next = change(relayProgressRef.current).slice(0, 10);
    relayProgressRef.current = next;
    setRelayProgress(next);
    try { window.localStorage.setItem(progressKey(storageScope), JSON.stringify(next)); } catch { /* Progress still remains visible until this page closes. */ }
  }, [storageScope]);

  useEffect(() => {
    // Finished swaps from earlier visits are not shown again; only swaps still in flight resume. A swap that was
    // started but never sent (no transaction) is dropped too: it can't be in flight.
    const saved = readRelayProgress(storageScope).filter((item) => !isTerminalSwapStatus(item) && !isAbandonedSwap(item, Date.now()));
    relayProgressRef.current = saved;
    setRelayProgress(saved);
    try { window.localStorage.setItem(progressKey(storageScope), JSON.stringify(saved)); } catch { /* Not critical. */ }
  }, [storageScope]);

  // A "Confirm in your wallet" card whose wallet request was closed without an answer never hears back from the
  // wallet; clear it once it's clearly abandoned.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      if (relayProgressRef.current.some((item) => isAbandonedSwap(item, now))) commitRelayProgress((current) => current.filter((item) => !isAbandonedSwap(item, now)));
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [commitRelayProgress]);

  const saveExecuteProgress = useCallback((result: Execute, status: RelayProgressStatus = 'waiting') => {
    const requestId = relayRequestId(result);
    if (!requestId) return;
    const currencyIn = result.details?.currencyIn;
    const currencyOut = result.details?.currencyOut;
    const now = new Date().toISOString();
    commitRelayProgress((current) => {
      const previous = current.find((item) => item.requestId === requestId);
      const item: RelayProgressItem = {
        requestId,
        walletAddress: result.details?.sender || previous?.walletAddress,
        inputLabel: [currencyIn?.amountFormatted, currencyIn?.currency?.symbol].filter(Boolean).join(' ') || previous?.inputLabel,
        outputLabel: [currencyOut?.amountFormatted, currencyOut?.currency?.symbol].filter(Boolean).join(' ') || previous?.outputLabel,
        originChainId: currencyIn?.currency?.chainId || previous?.originChainId,
        destinationChainId: currencyOut?.currency?.chainId || previous?.destinationChainId,
        status,
        txHashes: [...(previous?.txHashes || []), ...relayStepHashes(result)].filter((hash, index, all) => all.findIndex((entry) => entry.txHash === hash.txHash && entry.chainId === hash.chainId) === index),
        startedAt: previous?.startedAt || now,
        updatedAt: now,
      };
      return [item, ...current.filter((entry) => entry.requestId !== requestId)];
    });
  }, [commitRelayProgress]);

  const applyRelayIntentStatus = useCallback((requestId: string, result: RelayIntentStatus) => {
    const status = relayProgressStatus(result.status);
    const now = new Date().toISOString();
    commitRelayProgress((current) => current.map((item) => item.requestId !== requestId ? item : {
      ...item,
      status,
      originChainId: Number(result.originChainId) || item.originChainId,
      destinationChainId: Number(result.destinationChainId) || item.destinationChainId,
      txHashes: [
        ...item.txHashes,
        ...(result.inTxHashes || []).map((txHash) => ({ txHash, chainId: Number(result.originChainId) || item.originChainId || 0 })),
        ...(result.txHashes || []).map((txHash) => ({ txHash, chainId: Number(result.destinationChainId) || item.destinationChainId || item.originChainId || 0 })),
      ].filter((hash, index, all) => Boolean(hash.chainId) && all.findIndex((entry) => entry.txHash === hash.txHash && entry.chainId === hash.chainId) === index),
      // quote/v3 status reports refundFailReason "N/A" on every request, successful ones included: only a real reason on a
      // refund or failure counts.
      note: result.refundFailReason && !/^(n\/?a|none|null)$/i.test(String(result.refundFailReason).trim()) && /refund|fail/i.test(String(result.status ?? ''))
        ? 'The automatic refund didn’t complete. Contact us with this request ID.' : undefined,
      updatedAt: result.updatedAt ? new Date(result.updatedAt).toISOString() : now,
    }));
  }, [commitRelayProgress]);

  // Relay's own transaction modal is switched off (scripts/patch-relay-empty-amount.mjs), so the tracker shows the
  // swap from the moment Swap is pressed: "Confirm in your wallet", keyed by the quote's request id, which the
  // later progress updates reuse.
  const seedPendingProgress = useCallback((data: Record<string, unknown> | undefined) => {
    const requestId = typeof data?.quote_id === 'string' ? data.quote_id : '';
    if (!requestId) return;
    const label = (amount: unknown, symbol: unknown) => [typeof amount === 'number' && amount > 0 ? amount.toLocaleString('en-US', { maximumSignificantDigits: 6 }) : null, typeof symbol === 'string' ? symbol : null].filter(Boolean).join(' ');
    const now = new Date().toISOString();
    const originChainId = Number(data?.chain_id_in) || undefined;
    const walletAddress = originChainId === SOLANA_CHAIN_ID ? wallet.solanaAddress : originChainId === RELAY_BITCOIN_CHAIN_ID ? wallet.bitcoinAddress : evmWalletClient?.account.address;
    if (!walletAddress) return;
    commitRelayProgress((current) => current.some((item) => item.requestId === requestId) ? current : [{
      requestId, walletAddress, status: 'waiting', txHashes: [], startedAt: now, updatedAt: now,
      inputLabel: label(data?.amount_in_formatted, data?.currency_in) || undefined,
      outputLabel: label(data?.amount_out_formatted, data?.currency_out) || undefined,
      originChainId,
      destinationChainId: Number(data?.chain_id_out) || undefined,
    }, ...current]);
  }, [commitRelayProgress, wallet.solanaAddress, wallet.bitcoinAddress, evmWalletClient]);

  const removeRelayProgress = useCallback((requestId: string) => {
    commitRelayProgress((current) => current.filter((item) => item.requestId !== requestId));
  }, [commitRelayProgress]);

  const pendingProgressIds = relayProgress.filter((item) => item.status !== 'success' && item.status !== 'refund'
    && !(item.status === 'failure' && item.note)).slice(0, 3).map((item) => item.requestId).join(',');

  const progressStatusQuery = useQuery({
    queryKey: ['relay-progress-status', pendingProgressIds],
    enabled: Boolean(pendingProgressIds),
    queryFn: async ({ queryKey }) => {
      const ids = String(queryKey[1] || '').split(',').filter(Boolean);
      return Promise.all(ids.map(async (requestId) => {
        try {
          const response = await fetch(`/api/relay/intents/status/v3?requestId=${encodeURIComponent(requestId)}`, { cache: 'no-store' });
          if (!response.ok) return null;
          return { requestId, result: await response.json() as RelayIntentStatus };
        } catch { return null; }
      }));
    },
    refetchInterval: pendingProgressIds ? 12_000 : false,
    refetchOnWindowFocus: true,
    retry: false,
  });

  useEffect(() => {
    for (const update of progressStatusQuery.data || []) {
      if (update) applyRelayIntentStatus(update.requestId, update.result);
    }
  }, [progressStatusQuery.dataUpdatedAt, progressStatusQuery.data, applyRelayIntentStatus]);

  const relayWallet = useMemo(() => {
    if (originChainId === SOLANA_CHAIN_ID) return wallet.solanaRelayWallet;
    if (originChainId === RELAY_BITCOIN_CHAIN_ID) return wallet.bitcoinRelayWallet;
    return evmWalletClient ? adaptViemWallet(evmWalletClient) : undefined;
  }, [originChainId, wallet.solanaRelayWallet, wallet.bitcoinRelayWallet, evmWalletClient]);

  useEffect(() => { setGasTopUp(null); }, [fromToken?.chainId, fromToken?.address, toToken?.chainId, toToken?.address]);
  const evmAddress = evmWalletClient?.account.address;
  const evmChainNow = evmWalletClient?.chain?.id;
  // Every connected wallet that can trade (owner, 27 Nov): the Sell picker switches which one pays and the Buy picker
  // where it lands (or a pasted address).
  const linkedWallets = useMemo<LinkedWallet[]>(() => {
    const linked: LinkedWallet[] = [];
    // In the picker (owner, 27 Nov; drawn by our Relay Kit patch): the wallet's icon, then a small line above the address,
    // "Instant" (mint) for a PicoSwap wallet, "External · Solflare" for one the user brought.
    const add = (address: string, vmType: LinkedWallet['vmType']) => {
      if (linked.some((entry) => entry.address.toLowerCase() === address.toLowerCase())) return;
      const known = wallet.tradingWallets.find((entry) => entry.address.toLowerCase() === address.toLowerCase());
      linked.push({
        address, vmType, connector: 'privy',
        walletLogoUrl: known?.icon,
        picoLabel: known ? (known.picoswap ? 'Instant' : `External · ${known.name}`) : undefined,
        picoInstant: Boolean(known?.picoswap),
      } as LinkedWallet);
    };
    if (wallet.solanaAddress) add(wallet.solanaAddress, 'svm');
    if (evmAddress) add(evmAddress, 'evm');
    if (wallet.bitcoinAddress) add(wallet.bitcoinAddress, 'bvm');
    for (const entry of wallet.tradingWallets) add(entry.address, entry.namespace === 'solana' ? 'svm' : 'evm');
    return linked;
  }, [wallet.solanaAddress, evmAddress, wallet.bitcoinAddress, wallet.tradingWallets]);
  const visibleRelayProgress = useMemo(() => relayProgress.filter((item) => item.walletAddress && linkedWallets.some((linked) => (
    item.originChainId === RELAY_BITCOIN_CHAIN_ID
      ? linked.address.toLowerCase() === item.walletAddress!.toLowerCase()
      : item.originChainId === SOLANA_CHAIN_ID || !item.originChainId
        ? linked.address === item.walletAddress
        : linked.address.toLowerCase() === item.walletAddress!.toLowerCase()
  ))), [relayProgress, linkedWallets]);

  const selectChain = useCallback((id: number) => {
    const selected = chains.find((chain) => chain.id === id);
    if (!selected) return;
    const base = defaultPair(selected);
    // Every network starts on selling its coin for its stablecoin (owner, 4 Dec), the landing ticket too.
    const { sell, buy } = base;
    pendingAmount.current = '';
    setChainId(id);
    setFromToken(sell);
    setToToken(id === RELAY_BITCOIN_CHAIN_ID ? USDC_ETHEREUM : buy);
    onSelectedChainChange(id);
  }, [chains, onSelectedChainChange]);

  // "Reset swap": back to the default pair on Solana with no amount.
  const resetSwap = useCallback(() => {
    playSound('tick');
    pendingAmount.current = '';
    setMode('single');
    setChainId(SOLANA_CHAIN_ID);
    setFromToken({ ...DEFAULT_SOL });
    setToToken({ ...DEFAULT_USDC });
    onSelectedChainChange(SOLANA_CHAIN_ID);
  }, [onSelectedChainChange]);
  const resetRow = <div className="swap-reset-row"><button type="button" className="swap-reset" onClick={resetSwap}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 2.64-6.36L3 8.3" /><path d="M3 3v5.3h5.3" /></svg>Reset swap</button></div>;

  const selectSingleChain = useCallback((id: number) => {
    if (!chains.some((chain) => chain.id === id)) return;
    if (id === RELAY_BITCOIN_CHAIN_ID) {
      // Bitcoin has no Bitcoin-to-Bitcoin market. Keep BTC available as a
      // source asset in Relay's cross-chain flow only.
      setMode('multi');
      selectChain(id);
      return;
    }
    setMode('single');
    selectChain(id);
  }, [chains, selectChain]);

  useImperativeHandle(ref, () => ({
    async applyIntent(intent: SwapIntent) {
      const chainOf = (side: IntentSide, fallback?: number) => chains.find((chain) => chain.id === side.chainId)
        ?? (side.chainName ? chains.find((chain) => [chain.name, chain.displayName].some((name) => name?.toLowerCase() === side.chainName!.toLowerCase())) : undefined)
        ?? chains.find((chain) => chain.id === fallback);
      const sellChain = chainOf(intent.sell, fromToken?.chainId ?? chainId);
      const buyChain = chainOf(intent.buy, sellChain?.id);
      if (!sellChain || !buyChain) return false;
      const [sell, buy] = await Promise.all([
        intent.sell.symbol || intent.sell.address ? intentToken(sellChain, intent.sell) : Promise.resolve(defaultPair(sellChain).buy ?? null),
        intent.buy.symbol || intent.buy.address ? intentToken(buyChain, intent.buy) : Promise.resolve(defaultPair(buyChain).buy ?? null),
      ]);
      if (!sell || !buy) return false;
      // The amount on the Sell side: a token amount as typed, a dollar amount at today's price. Halves and "max" depend on
      // the balance, so the user types those (the $50 / Max buttons sit right above).
      let amount = '';
      if ((intent.amountSide ?? 'sell') === 'sell' && intent.amount) {
        if (intent.amountKind === 'token' || !intent.amountKind) amount = intent.amount;
        else if (intent.amountKind === 'usd') {
          const price = await fetch(`/api/relay/currencies/token/price/v2?address=${encodeURIComponent(sell.address)}&chainId=${sell.chainId}`)
            .then((response) => (response.ok ? response.json() : null)).then((body) => Number(body?.price)).catch(() => NaN);
          if (Number.isFinite(price) && price > 0) amount = String(+(Number(intent.amount) / price).toPrecision(6));
        }
      }
      pendingAmount.current = amount;
      setMode(sell.chainId === buy.chainId ? 'single' : 'multi');
      setChainId(sell.chainId);
      setFromToken({ ...sell });
      setToToken({ ...buy });
      onSelectedChainChange(sell.chainId);
      return true;
    },
    setBuyToken(token: RelayToken) {
      if (!chains.some((chain) => chain.id === token.chainId) || DESTINATION_ONLY_CHAIN_IDS.has(fromToken?.chainId ?? -1)) return false;
      // The same token on both sides would be no swap: sell the network's own coin instead.
      const sameAsSell = fromToken && fromToken.chainId === token.chainId && fromToken.address.toLowerCase() === token.address.toLowerCase();
      const sellChain = chains.find((chain) => chain.id === token.chainId);
      if (sameAsSell && sellChain) {
        const native = sellChain.currency;
        setFromToken({ chainId: sellChain.id, address: native?.address ?? '0x0000000000000000000000000000000000000000', name: native?.name ?? native?.symbol ?? 'Coin', symbol: native?.symbol ?? '', decimals: native?.decimals ?? 18, logoURI: sellChain.iconUrl ?? '', verified: true });
      }
      const sellChainId = sameAsSell ? token.chainId : fromToken?.chainId ?? token.chainId;
      setMode(sellChainId === token.chainId ? 'single' : 'multi');
      if (sellChainId === token.chainId) setChainId(token.chainId);
      setToToken({ ...token });
      return true;
    },
    selectSingleChain,
    flip() {
      if (!fromToken || !toToken || DESTINATION_ONLY_CHAIN_IDS.has(toToken.chainId)) return false;
      if (mode === 'single' && fromToken.chainId !== toToken.chainId) return false;
      const [sell, buy] = [toToken, fromToken];
      setFromToken(sell);
      setToToken(buy);
      if (sell.chainId !== chainId) { setChainId(sell.chainId); onSelectedChainChange(sell.chainId); }
      return true;
    },
  }), [selectSingleChain, fromToken, toToken, mode, chainId, onSelectedChainChange, chains]);

  function useSingleChain() {
    if (mode === 'single' && originChainId !== RELAY_BITCOIN_CHAIN_ID) return;
    const target = chains.find((chain) => chain.id === originChainId && chain.id !== RELAY_BITCOIN_CHAIN_ID)
      ?? chains.find((chain) => chain.id !== RELAY_BITCOIN_CHAIN_ID);
    if (!target) return;
    if (fromToken?.chainId === target.id && toToken?.chainId === target.id) setChainId(target.id);
    else selectChain(target.id);
    setMode('single');
  }

  function connectForChain(id: number, link = false) {
    if (!wallet.walletEnabled) return onConnectWallet();
    if (!link) onBeforeConnect?.();
    // Nothing connected yet: Privy's full window (a wallet, or email / Google / X); otherwise one more wallet for that chain.
    const nothing = !wallet.activeAddress;
    wallet.openConnect(nothing && !link ? undefined : id === SOLANA_CHAIN_ID ? 'solana' : id === RELAY_BITCOIN_CHAIN_ID ? 'bip122' : 'eip155');
  }

  const setSlippageTolerance = useCallback((value: string | undefined) => {
    setSlippageToleranceValue(value);
    try {
      if (value) window.localStorage.setItem(SLIPPAGE_STORAGE_KEY, value);
      else window.localStorage.removeItem(SLIPPAGE_STORAGE_KEY);
    } catch {
      // The setting remains active for this page if browser storage is unavailable.
    }
  }, []);

  const handleSwapSuccess = useCallback((result: Execute) => {
    try {
      const currencyIn = result.details?.currencyIn;
      const currencyOut = result.details?.currencyOut;
      const txHash = result.steps.flatMap((step) => step.items || [])
        .flatMap((item) => item.txHashes || [])[0];
      // Gasless swaps (USDC on EVM chains: the user only signs, Relay's relayer sends the transaction) have no
      // transaction of the user's: the Relay request ID keys the record instead, so they reach Recent swaps too.
      const recordKey = txHash?.txHash || relayRequestId(result);

      saveExecuteProgress(result, 'success');
      if (currencyIn?.currency && currencyOut?.currency && recordKey) {
        onSwapSuccess({
          date: new Date().toISOString(),
          inputToken: currencyIn.currency.symbol || currencyIn.currency.name || 'Token',
          inputAmount: currencyIn.amountFormatted || '—',
          outputToken: currencyOut.currency.symbol || currencyOut.currency.name || 'Token',
          outputAmount: currencyOut.amountFormatted || '—',
          signature: recordKey,
          requestId: relayRequestId(result),
          chainId: currencyIn.currency.chainId || txHash?.chainId,
          outputChainId: currencyOut.currency.chainId || txHash?.chainId,
          walletAddress: result.details?.sender,
          inputMints: currencyIn.currency.address ? [currencyIn.currency.address] : [],
          outputMints: currencyOut.currency.address ? [currencyOut.currency.address] : [],
        });

        const balanceAddress = result.details?.sender;
        if (balanceAddress) {
          const walletBalanceQuery = ({ queryKey }: { queryKey: readonly unknown[] }) => {
            const key = String(queryKey[0] ?? '').toLowerCase();
            return (key.includes('balance') || key === 'readcontract' || key === 'getbalance')
              && queryKeyContainsWallet(queryKey, balanceAddress);
          };
          void queryClient.invalidateQueries({ predicate: walletBalanceQuery, refetchType: 'active' }).catch((error) => {
            console.warn('[PicoSwap] Could not refresh wallet balances after swap:', error);
          });
          const solanaTokens = [currencyIn.currency, currencyOut.currency]
            .filter((token) => token && token.chainId === SOLANA_CHAIN_ID && token.address)
            .map((token) => ({ chainId: token!.chainId, address: token!.address }));
          const readConfirmedSolanaBalances = () => Promise.all(solanaTokens.map((token) =>
            refreshSolanaTokenBalance(queryClient, chains, balanceAddress, token),
          ));
          void readConfirmedSolanaBalances().catch((error) => {
            console.warn('[PicoSwap] Could not read confirmed Solana balances after swap:', error);
          });
          // Recheck once after the RPC/indexer has had time to expose the confirmed swap.
          window.setTimeout(() => {
            void Promise.all([
              queryClient.refetchQueries({ predicate: walletBalanceQuery, type: 'active' }),
              readConfirmedSolanaBalances(),
            ]).catch((error) => {
              console.warn('[PicoSwap] Could not recheck wallet balances after swap:', error);
            });
          }, 1_500);
        }
      }
    } catch (error) {
      // Keep Relay's completion flow alive even if local activity recording fails.
      console.error('[PicoSwap] Could not record the completed Relay swap:', error);
    }
  }, [chains, onSwapSuccess, queryClient, saveExecuteProgress]);

  return (
    <section ref={panelRef} className="relay-swap-panel spotlight" aria-label="Swap form">
      <div className="relay-panel-heading">
        {available && networkInHeading && (
          <NetworkPicker
            chains={chains.filter((chain) => !DESTINATION_ONLY_CHAIN_IDS.has(chain.id))}
            current={chains.find((chain) => chain.id === originChainId)}
            crossChain={mode === 'multi'}
            onPick={selectSingleChain}
            onCrossChain={() => setMode('multi')}
          />
        )}
        {available && <SlippageSettings value={slippageTolerance} onChange={setSlippageTolerance} />}
      </div>

      {available ? (
        <div className="relay-widget-shell" data-trade-mode="own" onInput={(event) => {
          const target = event.target as HTMLInputElement;
          if (target?.tagName === 'INPUT' && looksLikePicoToken(target.value) && !warnedPico.current) { warnedPico.current = true; notify('Tokens using the PicoSwap name are not ours.', 'error'); }
        }}>
          {!networkInHeading && <div className="swap-mode-controls">
            {fromToken?.chainId !== RELAY_BITCOIN_CHAIN_ID && toToken?.chainId !== RELAY_BITCOIN_CHAIN_ID && (
              <div className="swap-mode-switch" role="group" aria-label="Swap mode">
                <button type="button" aria-pressed={mode === 'single'} onClick={useSingleChain}>Single chain</button>
                <button type="button" aria-pressed={mode === 'multi'} onClick={() => setMode('multi')}>Cross-chain</button>
              </div>
            )}
            {mode === 'single' && (
              <select aria-label="Swap network" value={chainId} onChange={(event) => selectChain(Number(event.target.value))}>
                {chains.filter((chain) => chain.id !== RELAY_BITCOIN_CHAIN_ID && !DESTINATION_ONLY_CHAIN_IDS.has(chain.id)).map((chain) => <option key={chain.id} value={chain.id}>{relayChainLabel(chain)}</option>)}
              </select>
            )}
          </div>}
          <SwapWidget
            fromToken={fromToken}
            setFromToken={(token) => {
              // Destination-only chains (Hyperliquid, Tron, TON, XRP) can't be a source: no wallet for them yet.
              if (token && DESTINATION_ONLY_CHAIN_IDS.has(token.chainId)) return;
              if (token?.chainId === RELAY_BITCOIN_CHAIN_ID && (!toToken || toToken.chainId === RELAY_BITCOIN_CHAIN_ID || !bitcoinPairAllowed(token, toToken))) setToToken(USDC_ETHEREUM);
              else if (!bitcoinPairAllowed(token, toToken)) { toast(BITCOIN_PAIR_RULE, 'info', 'error'); return; }
              if (!token || (chains.some((chain) => chain.id === token.chainId) && (lockedChainId === undefined || token.chainId === lockedChainId))) {
                setFromToken(token);
              }
            }}
            toToken={toToken}
            setToToken={(token) => {
              if (token?.chainId === RELAY_BITCOIN_CHAIN_ID && (!fromToken || fromToken.chainId === RELAY_BITCOIN_CHAIN_ID || !bitcoinPairAllowed(fromToken, token))) setFromToken(USDC_ETHEREUM);
              else if (!bitcoinPairAllowed(fromToken, token)) { toast(BITCOIN_PAIR_RULE, 'info', 'error'); return; }
              if (!token || (chains.some((chain) => chain.id === token.chainId) && (lockedChainId === undefined || token.chainId === lockedChainId))) {
                setToToken(token);
              }
            }}
            lockChainId={lockedChainId}
            singleChainMode={mode === 'single'}
            defaultAmount="1" /* Owner, 4 Dec 2026: the page opens on Sell 1 SOL (the default pair SOL → USDC on Solana). */
            defaultTradeType="EXACT_INPUT"
            slippageTolerance={slippageTolerance}
            supportedWalletVMs={['evm', 'svm']}
            multiWalletSupportEnabled
            linkedWallets={linkedWallets}
            onSetPrimaryWallet={(address) => wallet.preferTradingWallet(address.startsWith('0x') ? 'eip155' : 'solana', address)}
            onLinkNewWallet={({ chain, direction }) => connectForChain(chain?.id ?? (direction === 'to' ? toToken?.chainId : originChainId) ?? chainId, true)}
            wallet={relayWallet}
            popularChainIds={popularChainIds}
            disableInputAutoFocus
            onConnectWallet={() => connectForChain(originChainId)}
            onAnalyticEvent={(name, data) => {
              trackRelayEvent(name, data);
              if (name === 'QUOTE_RECEIVED') {
                publishQuote(data); if (impactToast) warnPriceImpact(data as Record<string, unknown>);
                // What the top-up is worth: quote/v3 states it (details.currencyGasTopup, see the Relay Kit patch).
                const quote = data as { parameters?: { topupGas?: boolean }; chain_id_out?: number; gas_topup_usd?: string | null };
                const usd = Number(quote.gas_topup_usd ?? 0);
                setGasTopUp(quote.parameters?.topupGas && quote.chain_id_out ? { chainId: quote.chain_id_out, usd: usd > 0.05 ? usd : 0 } : null);
              }
              if (name === 'SWAP_CTA_CLICKED') seedPendingProgress(data as Record<string, unknown>);
              // A rejection in the wallet never reaches onSwapError: say so here (soft error cue).
              if (name === 'USER_REJECTED_WALLET') toast('Swap cancelled. Nothing was sent.', 'info', 'error');
            }}
            onSwapValidating={(result) => { markSwapStart(); saveExecuteProgress(result, 'waiting'); }}
            onSwapError={(error, result) => {
              const normalized = normalizeSwapError(error);
              const requestId = relayRequestId(result);
              if (normalized.cancelled) {
                const cancelledRequest = requestId || relayProgressRef.current.find((item) => item.status === 'waiting')?.requestId;
                if (cancelledRequest) removeRelayProgress(cancelledRequest);
              } else {
                if (result) saveExecuteProgress(result, 'failure');
                // Lets the second-quote card offer the same trade through 0x or Jupiter (same-chain swaps only).
                window.dispatchEvent(new CustomEvent('picoswap:relay-failed'));
              }
              onSwapFailure(normalized.message, normalized.kind);
              console.error('[PicoSwap] Relay swap failed before completion:', error);
            }}
            onSwapSuccess={handleSwapSuccess}
            {...{ picoBeforeCta: (state: RelayCtaState) => <>{resetRow}{beforeSwapButton?.(state)}</> }}
          />
          {gasTopUp && toToken && gasTopUp.chainId === toToken.chainId && (() => {
            const chain = chains.find((item) => item.id === gasTopUp.chainId);
            const coin = chain?.currency?.symbol ?? 'gas';
            return (
              <p className="swap-topup-line">
                Includes {gasTopUp.usd ? <><b className="num">${gasTopUp.usd.toFixed(2)}</b> of</> : 'a little'} {coin} for network fees on {chain ? relayChainLabel(chain) : 'that chain'}.
                {' '}Press × next to {coin} above to get only {toToken.symbol}.
              </p>
            );
          })()}
          <SwapTracker items={visibleRelayProgress} onDismiss={removeRelayProgress} />
        </div>
      ) : (
        <div className="relay-setup-gate" role="status">
          {checkingProviders || (readyToTrade && loadingNetworks) ? 'Loading swaps…'
            : providerCheckFailed ? 'Swaps couldn’t load. Refresh the page to try again.'
            : readyToTrade ? 'Networks couldn’t load. Refresh the page to try again.'
            : 'Swaps are paused right now. Try again in a moment.'}
          {import.meta.env.DEV && !checkingProviders && !providerCheckFailed && missingSetup.length > 0 && (
            <p>Missing local configuration: {missingSetup.join(', ')}.</p>
          )}
        </div>
      )}

    </section>
  );
});

export default RelaySwapPanel;
