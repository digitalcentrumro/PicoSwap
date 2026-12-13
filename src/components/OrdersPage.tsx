import { markFeatureUsed } from '../lib/feedback-flags';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { friendlyWalletError } from '../lib/wallet-errors';
import type { ReactNode } from 'react';
import { NetworkPicker, type SwapPair } from './RelaySwapPanel';
import { useQuery } from '@tanstack/react-query';
import { formatUnits, parseUnits } from 'viem';
import { useConfig, usePublicClient } from 'wagmi';
import { evmWalletFor, withWalletPermission } from '../lib/evm-wallet';
import { getAppChainLabel, RELAY_SOLANA_CHAIN_ID } from '../lib/chain-registry';
import { cancelCowOrder, cowOrderLink, cowSdk, limitOrderFeeBps, listCowOrders, placeCowLimitOrder } from '../lib/cow-orders';
import { isSupportedOrderChainId } from '../lib/order-networks';
import { cancelJupiterOrder, createDcaOrder, createLimitOrder, JUPITER_DCA_MIN_PER_ORDER_USD, JUPITER_MIN_ORDER_USD, listJupiterOrders, SOL_MINT, USDC_MINT, type JupiterOrder } from '../lib/jupiter-trigger';
import { track } from '../lib/analytics';
import { isStablecoinSymbol } from '../lib/stablecoins';

/**
 * The limit price is always quoted the way traders think about it: the price of the non-stablecoin
 * token in the stablecoin ("1 ETH = 1,750 USDC"). With no stablecoin in the pair it is the price of
 * the token being bought, in the token being sold.
 */
function priceSides(sell: PickedToken | null, buy: PickedToken | null) {
  if (!sell || !buy) return null;
  const baseIsBuy = isStablecoinSymbol(sell.symbol) || !isStablecoinSymbol(buy.symbol);
  return baseIsBuy ? { base: buy, quote: sell, baseIsBuy: true } : { base: sell, quote: buy, baseIsBuy: false };
}

/** Amount of the buy token received for `sellAmount` at limit `price` (quote per 1 base). */
function receiveAt(sellAmount: number, price: number, baseIsBuy: boolean) {
  return baseIsBuy ? sellAmount / price : sellAmount * price;
}
import TokenPicker, { searchTokens, type PickedToken } from './TokenPicker';
import { solanaMintDecimals, useLiveTokenBalance, useWalletHoldings } from '../lib/use-wallet-holdings';
import { getPublicClient } from 'wagmi/actions';
import { erc20Abi } from 'viem';
import { sameTokenAddress, SOLANA_NATIVE_MINT } from '../lib/zerion-chains';
import { useToast } from './ToastProvider';
import { reportTrade } from '../lib/first-trade';
import { useRelayNetworks, useWalletSession } from './Web3Providers';
import TradeProtections, { limitProtections } from './TradeProtections';

type Mode = 'limit' | 'dca';
/** Opens the order form pre-filled, e.g. from a Portfolio row: sell (or spend) this token on this chain. */
export type OrderRequest = {
  mode: Mode; chainId: number; nonce: number;
  /** Decimals may be unknown (e.g. a token from Launches); they are looked up from Relay's token list. */
  token: Omit<PickedToken, 'decimals'> & { decimals?: number | null };
  /** "sell": sell or spend this token for USDC (default). "buy": spend USDC on it. */
  side?: 'sell' | 'buy';
};
/** Left in the wallet when "Max" sells SOL, to pay network fees and account rent. */
const SOL_FEE_RESERVE = 10_000_000n;
const EXPIRY_OPTIONS = [['1 day', 86_400], ['7 days', 7 * 86_400], ['30 days', 30 * 86_400], ['90 days', 90 * 86_400]] as const;
const INTERVALS = [['Hourly', 3600], ['Daily', 86_400], ['Weekly', 7 * 86_400]] as const;
const USDC_SOLANA: PickedToken = { chainId: RELAY_SOLANA_CHAIN_ID, address: USDC_MINT, symbol: 'USDC', name: 'USD Coin', decimals: 6, logo: 'https://cdn.jsdelivr.net/gh/trustwallet/assets@master/blockchains/solana/assets/EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v/logo.png' };
/** Default pair on Solana: sell SOL, receive USDC (owner, 4 Dec: the coin is sold, the stablecoin bought). */
const SOL_SOLANA: PickedToken = { chainId: RELAY_SOLANA_CHAIN_ID, address: SOL_MINT, symbol: 'SOL', name: 'Solana', decimals: 9, logo: 'https://cdn.jsdelivr.net/gh/trustwallet/assets@master/blockchains/solana/info/logo.png' };
/**
 * The pair each limit-order chain opens with, as [dollar, coin]; the form sells the coin for the dollar (SOL → USDC). CoW
 * orders sell ERC-20 tokens only, so the coin is its wrapped token (WETH, WBNB…). Addresses are Relay's verified
 * featured tokens (names, decimals and logos come from there), or ORDER_EXTRA_TOKENS for verified ones Relay doesn't
 * feature (USDG, Robinhood Chain's dollar).
 */
const ORDER_DEFAULTS: Record<number, [dollar: string | null, coin: string]> = {
  1: ['0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2'],
  8453: ['0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', '0x4200000000000000000000000000000000000006'],
  42161: ['0xaf88d065e77c8cc2239327c5edb3a432268e5831', '0x82af49447d8a07e3bd95bd0d56f35241523fbab1'],
  56: ['0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d', '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c'],
  137: ['0x3c499c542cef5e3811e1192ce70d8cc03d5c3359', '0x0d500b1d8e8ef31e21c99d1db9a6444d3adf1270'],
  43114: ['0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e', '0xb31f66aa3c1e785363f0875a1b74e27b85fd66c7'],
  59144: ['0x176211869ca2b568f2a7d4ee941e073a821ee1ff', '0xe5d7c2a44ffddf6b295a15c148167daaaf5cf34f'],
  57073: ['0x2d270e6886d130d724215a266106e6832161eaed', '0x4200000000000000000000000000000000000006'],
  4663: ['0x5fc5360d0400a0fd4f2af552add042d716f1d168', '0x0bd7d308f8e1639fab988df18a8011f41eacad73'],
  9745: ['0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb', '0x6100e367285b01f48d07953803a2d8dca5d19873'],
};
/** Verified by Relay but not in its featured list. */
const ORDER_EXTRA_TOKENS: Record<string, PickedToken> = {
  '0x5fc5360d0400a0fd4f2af552add042d716f1d168': { chainId: 4663, address: '0x5fc5360d0400a0fd4f2af552add042d716f1d168', symbol: 'USDG', name: 'Global Dollar', decimals: 6, logo: 'https://assets.coingecko.com/coins/images/51281/standard/GDN_USDG_Token_200x200.png' },
};
const errorText = (cause: unknown) => friendlyWalletError(cause);
const num = (value: number) => value.toLocaleString('en-US', { maximumSignificantDigits: 8 });
/** Short amounts for the orders list: 487,655 · 7.64 · 0.0123. */
const shortNum = (value: number) => value.toLocaleString('en-US', value >= 1000 ? { maximumFractionDigits: 0 } : value >= 1 ? { maximumFractionDigits: 2 } : { maximumSignificantDigits: 3 });
const shortDate = (value?: string | null) => (value ? new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');
const COW_STATUS: Record<string, string> = { open: 'Active', fulfilled: 'Filled', cancelled: 'Cancelled', expired: 'Expired', presignaturePending: 'Pending' };

async function tokenUsdPrice(chainId: number, address: string) {
  const response = await fetch(`/api/relay/currencies/token/price/v2?address=${encodeURIComponent(address)}&chainId=${chainId}`);
  if (!response.ok) return null;
  const price = Number((await response.json() as { price?: string | number }).price);
  return Number.isFinite(price) && price > 0 ? price : null;
}

function toUnits(value: string, decimals: number) {
  try { return value.trim() ? parseUnits(value.trim(), decimals) : 0n; } catch { return 0n; }
}

/** Round "×" icon that cancels an open order. */
function CancelOrderButton({ busy, onCancel }: { busy: boolean; onCancel: () => void }) {
  return (
    <button type="button" className="order-cancel" disabled={busy} onClick={onCancel} aria-label="Cancel order" title="Cancel order">
      {busy ? <span className="spinner" aria-hidden="true" /> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17" /></svg>}
    </button>
  );
}

/** The Limit / DCA form of the Swap ticket (the old /orders page with its console frame is gone, 4 Dec 2026). */
export default function OrdersPage({ onConnectWallet, active, request, head, onPairChange, mode }: { onConnectWallet: () => void; active: boolean; request?: OrderRequest | null; head?: ReactNode; onPairChange?: (pair: SwapPair) => void; mode: Mode }) {
  const notify = useToast();
  const { chains } = useRelayNetworks();
  const { evmAddress, solanaAddress, signSolanaTransaction } = useWalletSession();
  const [limitChainId, setChainId] = useState<number>(RELAY_SOLANA_CHAIN_ID);
  const chainId = mode === 'dca' ? RELAY_SOLANA_CHAIN_ID : limitChainId;
  const supportedNetworks = useMemo(() => chains.filter((chain) => isSupportedOrderChainId(chain.id)), [chains]);
  const selectableNetworks = useMemo(() => mode === 'dca'
    ? supportedNetworks.filter((chain) => chain.id === RELAY_SOLANA_CHAIN_ID)
    : supportedNetworks, [mode, supportedNetworks]);
  const solana = chainId === RELAY_SOLANA_CHAIN_ID;
  const [sell, setSell] = useState<PickedToken | null>(SOL_SOLANA);
  const [buy, setBuy] = useState<PickedToken | null>(USDC_SOLANA);
  useEffect(() => { onPairChange?.({ sell: sell ?? undefined, buy: buy ?? undefined }); }, [sell?.chainId, sell?.address, buy?.chainId, buy?.address, onPairChange]);
  const [amount, setAmount] = useState('');
  const [price, setPrice] = useState('');
  // Solana: USD price of the token that is NOT the trigger token, to estimate "You receive".
  const [counterUsd, setCounterUsd] = useState<number | null>(null);
  useEffect(() => {
    setCounterUsd(null);
    if (!solana || mode !== 'limit' || !sell || !buy) return;
    const other = sell.address === USDC_MINT ? sell : buy;
    let live = true;
    void tokenUsdPrice(chainId, other.address).then((value) => { if (live) setCounterUsd(value); }).catch(() => {});
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [solana, mode, sell?.address, buy?.address, chainId]);
  const [expiry, setExpiry] = useState<number>(7 * 86_400);
  const partial = true;
  const [orderCount, setOrderCount] = useState('5');
  const [interval, setIntervalSeconds] = useState<number>(86_400);
  const [busy, setBusy] = useState<string | null>(null);

  const publicClient = usePublicClient({ chainId });
  const owner = solana ? solanaAddress : evmAddress;
  const { tokens: holdings } = useWalletHoldings([evmAddress, solanaAddress]);
  const sellBalance = useLiveTokenBalance(chainId, sell?.chainId === chainId ? sell : null, owner);
  const sellIsSol = solana && sell?.address === SOLANA_NATIVE_MINT;
  const spendable = sellBalance.data == null ? null : sellIsSol ? (sellBalance.data > SOL_FEE_RESERVE ? sellBalance.data - SOL_FEE_RESERVE : 0n) : sellBalance.data;
  const setFraction = (percent: number) => {
    if (spendable == null || !sell) return;
    const units = (spendable * BigInt(percent)) / 100n;
    setAmount(units > 0n ? formatUnits(units, sell.decimals).replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1') : '');
  };

  // Pre-fill from Portfolio or Launches: the chain, the token, and USDC on the other side (sell it for USDC, or
  // spend USDC on it). USDC itself gets nothing on the other side.
  useEffect(() => {
    if (!request) return;
    const { chainId: next, side = 'sell' } = request;
    const onSolana = next === RELAY_SOLANA_CHAIN_ID;
    setChainId(next); setPrice(''); setAmount(''); setSell(null); setBuy(null);
    let live = true;
    void (async () => {
      let token: PickedToken;
      if (request.token.decimals == null) {
        const rows = await searchTokens(next, request.token.address).catch(() => [] as PickedToken[]);
        const match = rows.find((row) => sameTokenAddress(row.address, request.token.address));
        // Brand-new tokens aren't in Relay's list yet: read the decimals from the chain (Solana: also Jupiter's token
        // list), retrying briefly so one slow or rate-limited answer doesn't fail the whole prefill.
        const fromChain = () => onSolana
          ? solanaMintDecimals(request.token.address)
          : getPublicClient(wagmiConfig, { chainId: next })?.readContract({ address: request.token.address as `0x${string}`, abi: erc20Abi, functionName: 'decimals' }).then(Number).catch(() => null) ?? Promise.resolve(null);
        const fromJupiter = async () => {
          if (!onSolana) return null;
          const list = await fetch(`/api/jupiter/tokens/v2/search?query=${encodeURIComponent(request.token.address)}`).then((r) => (r.ok ? r.json() : [])).catch(() => []) as Array<{ id?: string; decimals?: number }>;
          const found = list.find((row) => row.id === request.token.address)?.decimals;
          return Number.isInteger(found) ? found! : null;
        };
        let decimals: number | null = match?.decimals ?? null;
        for (let attempt = 0; decimals == null && attempt < 3 && live; attempt += 1) {
          if (attempt) await new Promise((resolve) => setTimeout(resolve, 600 * attempt));
          decimals = await fromChain() ?? await fromJupiter();
        }
        if (decimals == null) { if (live) notify(`Couldn’t load ${request.token.symbol}. Paste its address in the token list.`, 'info'); return; }
        token = { ...request.token, ...(match ?? {}), decimals, logo: match?.logo ?? request.token.logo };
      } else token = { ...request.token, decimals: request.token.decimals };
      const isUsdc = onSolana ? token.address === USDC_MINT : isStablecoinSymbol(token.symbol);
      const usdc = isUsdc ? null : onSolana ? USDC_SOLANA
        : (await searchTokens(next, 'USDC').catch(() => [] as PickedToken[])).find((row) => row.symbol === 'USDC') ?? null;
      if (!live) return;
      if (side === 'buy') { setSell(usdc); setBuy(token); } else { setSell(token); setBuy(usdc); }
    })();
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.nonce]);
  const wagmiConfig = useConfig();

  const solanaSigners = useMemo(() => solanaAddress && signSolanaTransaction ? {
    wallet: solanaAddress,
    signTransaction: signSolanaTransaction,
  } : null, [solanaAddress, signSolanaTransaction]);

  /** A chain's opening pair as picker tokens, from Relay's featured tokens (null when Relay doesn't list one). */
  const defaultPair = (next: number): [PickedToken | null, PickedToken | null] => {
    if (next === RELAY_SOLANA_CHAIN_ID) return [SOL_SOLANA, USDC_SOLANA];
    // ORDER_DEFAULTS lists [dollar, coin]; the form sells the coin for the dollar.
    const [buyAddress, sellAddress] = ORDER_DEFAULTS[next] ?? [null, null];
    const featured = chains.find((chain) => chain.id === next)?.featuredTokens ?? [];
    const pick = (address: string | null): PickedToken | null => {
      const token = address ? featured.find((item) => item.address?.toLowerCase() === address) : undefined;
      if (!token && address && ORDER_EXTRA_TOKENS[address]?.chainId === next) return ORDER_EXTRA_TOKENS[address];
      return token?.address && token.symbol && token.decimals != null
        ? { chainId: next, address: token.address, symbol: token.symbol, name: token.name ?? token.symbol, decimals: token.decimals, logo: token.metadata?.logoURI }
        : null;
    };
    return [pick(sellAddress), pick(buyAddress)];
  };
  const changeChain = (next: number) => {
    setChainId(next); setPrice('');
    const [nextSell, nextBuy] = defaultPair(next);
    setSell(nextSell); setBuy(nextBuy);
  };
  const flip = () => { setSell(buy); setBuy(sell); setPrice(''); };
  // Moving from an EVM limit order to DCA also replaces its tokens with a Solana pair.
  useEffect(() => {
    if (mode !== 'dca' || limitChainId === RELAY_SOLANA_CHAIN_ID) return;
    setChainId(RELAY_SOLANA_CHAIN_ID);
    setSell(SOL_SOLANA);
    setBuy(USDC_SOLANA);
    setPrice('');
  }, [mode, limitChainId]);

  /* ---------- Price targets ---------- */
  /**
   * Current price in the units the price field uses: USD for the trigger token on Solana; the base token in the
   * quote token on EVM (Relay's USD price feed, no wallet needed).
   */
  const [marketPrice, setMarketPrice] = useState<number | null>(null);
  const loadMarketPrice = useCallback(async (): Promise<number | null> => {
    if (!sell || !buy) return null;
    if (chainId === RELAY_SOLANA_CHAIN_ID) {
      const trigger = sell.address === USDC_MINT ? buy : sell;
      return tokenUsdPrice(chainId, trigger.address);
    }
    const sides = priceSides(sell, buy);
    if (!sides) return null;
    const [baseUsd, quoteUsd] = await Promise.all([tokenUsdPrice(chainId, sides.base.address), tokenUsdPrice(chainId, sides.quote.address)]);
    return baseUsd && quoteUsd ? baseUsd / quoteUsd : null;
  }, [sell, buy, chainId]);

  /** Sets the price to the current price times `factor` (2 = 2×, 0.75 = −25%). */
  const fillMarketPrice = useCallback(async (factor = 1) => {
    setBusy('price');
    try {
      const market = await loadMarketPrice();
      setMarketPrice(market);
      if (!market) { notify('No price for this pair right now.', 'info'); return; }
      setPrice(String(Number((market * factor).toPrecision(6))));
    } catch (cause) { notify(errorText(cause), 'error'); }
    finally { setBusy(null); }
  }, [loadMarketPrice, notify]);

  // Know the current price as soon as both tokens are chosen. EVM also pre-fills it so the field never starts
  // empty; Solana leaves it to the trader (a sell trigger at today's price would fill straight away).
  useEffect(() => {
    setMarketPrice(null);
    if (mode !== 'limit' || !sell || !buy) return;
    if (!solana && !price) { void fillMarketPrice(1); return; }
    let live = true;
    void loadMarketPrice().then((market) => { if (live) setMarketPrice(market); }).catch(() => undefined);
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sell?.address, buy?.address, chainId, mode]);

  /* ---------- EVM (CoW) ---------- */

  const cowOrders = useQuery({
    queryKey: ['picoswap', 'cow-orders', chainId, evmAddress],
    queryFn: () => listCowOrders(chainId, evmAddress as string),
    enabled: !solana && Boolean(evmAddress),
    staleTime: 20_000,
    refetchInterval: 30_000,
  });

  async function placeEvm() {
    if (!sell || !buy || !publicClient || !evmAddress) return;
    const sellAmount = toUnits(amount, sell.decimals);
    const priceNum = Number(price);
    if (!sellAmount || !(priceNum > 0)) { notify('Enter an amount and a price.', 'error'); return; }
    if (/^0x0{40}$/i.test(sell.address) || /^0xe{40}$/i.test(sell.address)) { notify(`Limit orders can’t sell ${sell.symbol} directly. Sell its wrapped version (like WETH).`, 'error'); return; }
    const received = receiveAt(Number(formatUnits(sellAmount, sell.decimals)), priceNum, priceSides(sell, buy)!.baseIsBuy);
    const buyAmount = toUnits(received.toFixed(Math.min(buy.decimals, 12)), buy.decimals);
    setBusy('place');
    try {
      const walletClient = await evmWalletFor(wagmiConfig, chainId, evmAddress);
      const orderUid = await withWalletPermission(walletClient, () => placeCowLimitOrder(cowSdk(chainId, publicClient, walletClient as never), publicClient, {
        chainId, owner: evmAddress as `0x${string}`, sellToken: sell.address as `0x${string}`, sellDecimals: sell.decimals,
        buyToken: buy.address as `0x${string}`, buyDecimals: buy.decimals, sellAmount, buyAmount, validForSeconds: expiry, partiallyFillable: partial,
        sellSymbol: sell.symbol, chainName: getAppChainLabel(chainId),
      }, (step) => setBusy(step === 'approve' ? 'approve' : 'sign')));
      notify('Order placed. It fills when the price is reached.', 'success');
      // Recorded for PicoSwap's public stats once CoW confirms it's ours; never blocks or fails the order.
      if (typeof orderUid === 'string') void fetch('/api/orders/track', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chainId, orderUid }) }).catch(() => undefined);
      markFeatureUsed('orders');
      reportTrade(evmAddress, 'limit', null, `${sell.symbol} → ${buy.symbol}`);
      track('limit_order_placed', { venue: 'cow', chain_id: chainId });
      setAmount('');
      void sellBalance.refetch();
      void cowOrders.refetch();
    } catch (cause) { notify(errorText(cause), 'error'); }
    finally { setBusy(null); }
  }


  async function cancelEvm(uid: string) {
    if (!publicClient) return;
    setBusy(`cancel:${uid}`);
    try {
      const walletClient = await evmWalletFor(wagmiConfig, chainId, evmAddress);
      await withWalletPermission(walletClient, () => cancelCowOrder(cowSdk(chainId, publicClient, walletClient as never), uid));
      notify('Order cancelled.', 'success');
      void cowOrders.refetch();
    } catch (cause) { notify(errorText(cause), 'error'); }
    finally { setBusy(null); }
  }

  /* ---------- Solana (Jupiter) ---------- */
  const [jupOrders, setJupOrders] = useState<JupiterOrder[] | null>(null);
  // Recent orders, both venues in one shape for the one-line rows; 7 per page.
  const [orderPage, setOrderPage] = useState(0);
  async function loadJupiterOrders() {
    if (!solanaAddress) { setJupOrders(null); return; }
    setBusy('jup-list');
    try { setJupOrders(await listJupiterOrders(solanaAddress)); }
    catch (cause) { notify(errorText(cause), 'error'); }
    finally { setBusy(null); }
  }
  useEffect(() => { if (solana && solanaAddress) void loadJupiterOrders(); else setJupOrders(null); },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [solana, solanaAddress]);

  async function placeSolana() {
    if (!solanaSigners || !sell || !buy) return;
    const inputAmount = toUnits(amount, sell.decimals);
    if (!inputAmount) { notify('Enter an amount.', 'error'); return; }
    setBusy('place');
    try {
      if (mode === 'dca') {
        const count = Math.max(2, Math.min(100, Math.floor(Number(orderCount) || 0)));
        const sellUsd = sell.address === USDC_MINT ? 1 : await tokenUsdPrice(chainId, sell.address);
        if (sellUsd && (amountNum * sellUsd) / count < JUPITER_DCA_MIN_PER_ORDER_USD) {
          throw new Error(`Each DCA buy needs at least $${JUPITER_DCA_MIN_PER_ORDER_USD}. Raise the total or use fewer buys.`);
        }
        await createDcaOrder(solanaSigners, { inputMint: sell.address, outputMint: buy.address, inputAmount: inputAmount.toString(), orderCount: count, intervalSeconds: interval });
        notify(`DCA started: ${count} buys of ${buy.symbol}.`, 'success');
        markFeatureUsed('orders');
      } else {
        if (!(priceNum > 0)) throw new Error('Enter a price in USD.');
        if (solanaReceive == null || !(solanaReceive > 0)) throw new Error('Couldn’t price this pair right now. Try again in a moment.');
        const orderUsd = sell.address === USDC_MINT ? amountNum : amountNum * priceNum;
        if (orderUsd < JUPITER_MIN_ORDER_USD) throw new Error(`Limit orders need at least $${JUPITER_MIN_ORDER_USD}.`);
        const takingAmount = toUnits(solanaReceive.toFixed(Math.min(buy.decimals, 9)), buy.decimals);
        if (!takingAmount) throw new Error('The amount to receive is too small.');
        await createLimitOrder(solanaSigners, {
          inputMint: sell.address, outputMint: buy.address, makingAmount: inputAmount.toString(), takingAmount: takingAmount.toString(),
          expiresAt: Date.now() + expiry * 1000,
        });
        markFeatureUsed('orders');
        notify(solanaBuying ? `Order placed. It fills when ${triggerSymbol} drops to $${priceNum} or lower.` : `Order placed. It fills when ${triggerSymbol} reaches $${priceNum} or higher.`, 'success');
      }
      reportTrade(solanaAddress, mode === 'dca' ? 'dca' : 'limit', null, `${sell.symbol} → ${buy.symbol}`);
      track('limit_order_placed', { venue: 'jupiter', kind: mode });
      setAmount('');
      void sellBalance.refetch();
      void loadJupiterOrders();
    } catch (cause) { notify(errorText(cause), 'error'); }
    finally { setBusy(null); }
  }

  async function cancelSolana(order: JupiterOrder) {
    if (!solanaSigners) return;
    setBusy(`cancel:${order.id}`);
    try { await cancelJupiterOrder(solanaSigners, order); notify('Order cancelled. The rest goes back to your wallet.', 'success'); void loadJupiterOrders(); }
    catch (cause) { notify(errorText(cause), 'error'); }
    finally { setBusy(null); }
  }

  const walletReady = solana ? Boolean(solanaAddress) : Boolean(evmAddress);
  const amountNum = Number(amount) || 0;
  const priceNum = Number(price) || 0;
  const triggerSymbol = sell && buy ? (sell.address === USDC_MINT ? buy.symbol : sell.symbol) : 'the token';
  const solanaBuying = Boolean(sell && sell.address === USDC_MINT);
  const count = Math.max(2, Math.floor(Number(orderCount) || 2));
  const sides = priceSides(sell, buy);
  const solanaReceive = (() => {
    if (!solana || mode !== 'limit' || !sell || !buy || !(amountNum > 0) || !(priceNum > 0) || !counterUsd) return null;
    // Trigger token is the one priced in USD: the buy token when selling USDC, otherwise the sell token.
    return sell.address === USDC_MINT ? (amountNum * counterUsd) / priceNum : (amountNum * priceNum) / counterUsd;
  })();
  const receive = !solana && mode === 'limit' && sides && amountNum > 0 && priceNum > 0 ? num(receiveAt(amountNum, priceNum, sides.baseIsBuy))
    : solanaReceive != null ? `≈ ${num(solanaReceive)}` : '';
  // Selling: take-profit targets above today's price. Buying: dip targets below it.
  const selling = solana ? !solanaBuying : sides ? !sides.baseIsBuy : false;
  const targets: Array<[string, number]> = selling
    ? [['2×', 2], ['3×', 3], ['5×', 5], ['10×', 10]]
    : [['−10%', 0.9], ['−25%', 0.75], ['−50%', 0.5], ['−80%', 0.2]];
  const priceTargets = (
    <div className="trade-quick trade-targets" role="group" aria-label={selling ? 'Sell targets' : 'Buy targets'}>
      <button type="button" disabled={!sell || !buy || busy === 'price'} onClick={() => void fillMarketPrice(1)}>{busy === 'price' ? '…' : 'Market'}</button>
      {targets.map(([label, factor]) => <button key={label} type="button" disabled={!sell || !buy || busy === 'price'} onClick={() => void fillMarketPrice(factor)}>{label}</button>)}
    </div>
  );
  const priceDistance = (() => {
    if (!marketPrice || !(priceNum > 0)) return null;
    const ratio = priceNum / marketPrice;
    const change = (ratio - 1) * 100;
    const text = Math.abs(change) < 0.05 ? 'At the current price' : ratio >= 2 ? `${Number(ratio.toFixed(1))}× the current price` : `${change > 0 ? '+' : '−'}${Math.abs(change).toFixed(Math.abs(change) < 10 ? 1 : 0)}% vs now`;
    return <span className={`trade-distance ${change >= 0 ? 'positive' : 'negative'}`} title={`Current price: ${solana || (sides && isStablecoinSymbol(sides.quote.symbol)) ? '$' : ''}${num(marketPrice)}`}>{text}</span>;
  })();
  const overBalance = Boolean(walletReady && sell && spendable != null && amount && toUnits(amount, sell.decimals) > spendable);
  const submitLabel = !walletReady ? `Connect ${solana ? 'Solana' : 'EVM'} wallet`
    : overBalance ? `Not enough ${sell?.symbol ?? ''}`
    : busy === 'approve' ? 'Approve in wallet…' : busy === 'sign' || busy === 'place' ? 'Confirm in wallet…'
    : !sell || !buy ? 'Choose tokens'
    : mode === 'dca' ? 'Start DCA' : 'Place limit order';

  type OrderRow = { key: string; id: string; status: string; what: ReactNode; meta: string; link: string | null; cancel: (() => void) | null };
  const orderRows: OrderRow[] = solana
    ? [...(jupOrders ?? [])].sort((a, b) => Date.parse(b.createdAt ?? '') - Date.parse(a.createdAt ?? '') || 0).map((order) => {
      // A finished order shows what actually traded; an open or unfilled one, what it asks for.
      const traded = order.filledInput != null && order.filledOutput != null && order.filledInput > 0;
      return {
        key: `${order.kind}:${order.id}`, id: order.id, status: order.status,
        what: order.kind === 'dca'
          ? <>{traded ? `${shortNum(order.filledInput ?? 0)} ` : ''}{order.inputSymbol} → {traded ? `${shortNum(order.filledOutput ?? 0)} ` : ''}{order.outputSymbol}</>
          : traded && order.status !== 'open'
            ? <>{shortNum(order.filledInput ?? 0)} {order.inputSymbol} <span className="order-arrow" role="img" aria-label="for">→</span> {shortNum(order.filledOutput ?? 0)} {order.outputSymbol}</>
            : <>{shortNum(order.inputAmount ?? 0)} {order.inputSymbol} <span className="order-arrow" role="img" aria-label="for at least">→ ≥</span> {shortNum(order.outputAmount ?? 0)} {order.outputSymbol}</>,
        meta: [order.kind === 'dca' ? `DCA${!traded && order.perBuy != null ? `, ${shortNum(order.perBuy)} ${order.inputSymbol} per buy` : ''}` : 'Limit', order.createdAt ? shortDate(order.createdAt) : '',
          order.status === 'open' && order.expiresAt ? `expires ${shortDate(order.expiresAt)}` : ''].filter(Boolean).join(' · '),
        link: order.fillTx ? `https://solscan.io/tx/${order.fillTx}` : null,
        cancel: order.status === 'open' ? () => void cancelSolana(order) : null,
      };
    })
    : [...(cowOrders.data ?? [])].sort((a, b) => Date.parse(b.creationDate) - Date.parse(a.creationDate)).map((order) => ({
      key: order.uid, id: order.uid, status: order.status, what: <>Limit order</>,
      meta: ['Limit', shortDate(order.creationDate)].join(' · '),
      link: cowOrderLink(chainId, order.uid),
      cancel: order.status === 'open' ? () => void cancelEvm(order.uid) : null,
    }));
  // The ticket lists 3 at a time under the form.
  const perPage = 3;
  const orderPages = Math.max(1, Math.ceil(orderRows.length / perPage));
  useEffect(() => { setOrderPage(0); }, [solana, chainId, walletReady]);
  useEffect(() => { if (orderPage > orderPages - 1) setOrderPage(orderPages - 1); }, [orderPage, orderPages]);

  const form = (
      <section className="trade-card" aria-label="New order">
        <div className="trade-field">
          <div className="trade-field-top"><span>{mode === 'dca' ? 'Total to spend' : 'You sell'}</span>
            {walletReady && sell && <button type="button" className="trade-balance" disabled={spendable == null} onClick={() => setFraction(100)} title="Use the maximum">
              Balance <b className="num">{sellBalance.data == null ? (sellBalance.isError ? '—' : '…') : num(Number(formatUnits(sellBalance.data, sell.decimals)))}</b> {sell.symbol}
            </button>}
          </div>
          <div className="trade-field-main">
            <input id="order-amount" inputMode="decimal" placeholder="0" value={amount} onChange={(event) => setAmount(event.target.value.replace(/[^\d.]/g, ''))} aria-label="Amount" />
            <TokenPicker chainId={chainId} value={sell?.chainId === chainId ? sell : null} onChange={(token) => { if (token.chainId === chainId) setSell(token); }} label="Token to sell" holdings={holdings} />
          </div>
          {walletReady && sell && spendable != null && spendable > 0n && <div className="trade-quick trade-percent">
            {[25, 50, 75, 100].map((percent) => <button key={percent} type="button" onClick={() => setFraction(percent)}>{percent === 100 ? 'Max' : `${percent}%`}</button>)}
          </div>}
          {overBalance && <div className="trade-field-foot is-warning"><span>You have {num(Number(formatUnits(spendable ?? 0n, sell!.decimals)))} {sell!.symbol}{sellIsSol ? ' to spend (0.01 SOL stays for fees)' : ''}.</span></div>}
          {mode === 'dca' && sell && <div className="trade-field-foot"><span>{amountNum > 0 ? `${num(amountNum / count)} ${sell.symbol} per buy · ` : ''}Minimum ${JUPITER_DCA_MIN_PER_ORDER_USD} per buy</span></div>}
        </div>

        <button type="button" className="trade-flip" aria-label="Swap the two tokens" onClick={flip}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4v16m0 0-4-4m4 4 4-4M17 20V4m0 0-4 4m4-4 4 4" /></svg>
        </button>

        <div className="trade-field">
          <div className="trade-field-top"><span>{mode === 'dca' ? 'You buy' : 'You receive'}</span></div>
          <div className="trade-field-main">
            <output className={`trade-output num${receive ? '' : ' is-empty'}`}>{receive || (mode === 'dca' ? 'Spread over time' : 'At the trigger price')}</output>
            <TokenPicker chainId={chainId} value={buy?.chainId === chainId ? buy : null} onChange={(token) => { if (token.chainId === chainId) setBuy(token); }} label="Token to buy" holdings={holdings} />
          </div>
        </div>

        {mode === 'limit' && !solana && (() => {
          const dollar = !sides || isStablecoinSymbol(sides.quote.symbol);
          return (
            <div className="trade-field">
              <div className="trade-field-top"><span>{!sides ? 'Trigger price'
                : dollar ? (sides.baseIsBuy ? `Buy ${sides.base.symbol} when its price drops to` : `Sell ${sides.base.symbol} when its price reaches`)
                : <>{sides.baseIsBuy ? 'Buy' : 'Sell'} {sides.base.symbol} when 1 {sides.base.symbol} =</>}</span></div>
              <div className="trade-field-main">
                {dollar && <span className="trade-field-prefix">$</span>}
                <input id="order-price" inputMode="decimal" placeholder={dollar ? '0.00' : '0'} value={price} onChange={(event) => setPrice(event.target.value.replace(/[^\d.]/g, ''))} aria-label={dollar ? 'Trigger price in USD' : 'Limit price'} />
                {sides && !dollar && <span className="trade-pill"><span>{sides.quote.symbol}</span></span>}
              </div>
              {priceTargets}
              {sides && <div className="trade-field-foot"><span>{sides.baseIsBuy ? 'Fills at this price or lower.' : 'Fills at this price or higher.'}</span>{priceDistance}</div>}
            </div>
          );
        })()}

        {mode === 'limit' && solana && (
          <div className="trade-field">
            <div className="trade-field-top">
              <span>{solanaBuying ? `Buy ${triggerSymbol} when its price drops to` : `Sell ${triggerSymbol} when its price reaches`}</span>
            </div>
            <div className="trade-field-main"><span className="trade-field-prefix">$</span><input id="order-trigger" inputMode="decimal" placeholder="0.00" value={price} onChange={(event) => setPrice(event.target.value.replace(/[^\d.]/g, ''))} aria-label="Trigger price in USD" /></div>
            {priceTargets}
            <div className="trade-field-foot"><span>{solanaBuying ? 'Fills at this price or lower.' : 'Fills at this price or higher.'} Minimum ${JUPITER_MIN_ORDER_USD}.</span>{priceDistance}</div>
          </div>
        )}

        {mode === 'dca' ? (
          <div className="trade-options">
            <label className="trade-option"><span>Number of buys</span><input id="order-count" className="trade-count num" inputMode="numeric" value={orderCount} onChange={(event) => setOrderCount(event.target.value.replace(/\D/g, ''))} /></label>
            <div className="trade-option"><span>How often</span><div className="trade-quick">{INTERVALS.map(([label, seconds]) => <button key={seconds} type="button" aria-pressed={interval === seconds} onClick={() => setIntervalSeconds(seconds)}>{label}</button>)}</div></div>
          </div>
        ) : (
          <div className="trade-options">
            <div className="trade-option"><span>Expires in</span><div className="trade-quick">{EXPIRY_OPTIONS.map(([label, seconds]) => <button key={seconds} type="button" aria-pressed={expiry === seconds} onClick={() => setExpiry(seconds)}>{label}</button>)}</div></div>
            {/* Orders on CoW fill in parts as the price is reached (partial fills on, no switch: same form as Solana). */}
          </div>
        )}

        <button type="button" className="primary-button trade-submit" disabled={Boolean(busy) || (walletReady && (!sell || !buy || overBalance))} onClick={() => void (walletReady ? (solana ? placeSolana() : placeEvm()) : onConnectWallet())}>{submitLabel}</button>
        <p className="trade-note">{solana
          ? 'Runs on Jupiter, with no PicoSwap fee. Tokens wait in a vault you control and come back if you cancel.'
          : `Runs on CoW Protocol: no gas to place or cancel, protected from MEV. PicoSwap’s ${limitOrderFeeBps() / 100}% fee applies only when the order fills: $${(1000 * limitOrderFeeBps() / 10_000).toFixed(2)} on $1,000. An order may first need a wallet approval for its amount (a small gas fee).`}</p>
        {/* Owner, 29 Nov: show what protects the order (CoW chains: front-running and MEV protection). */}
        {mode === 'limit' && <TradeProtections badges={limitProtections(!solana)} />}
      </section>
  );

  // Your orders with their cancel buttons (owner, 4 Dec 2026: /orders retired; the list lives under the ticket now).
  const recentOrders = (
    <>
          <ul className="order-list">
            {orderRows.slice(orderPage * perPage, (orderPage + 1) * perPage).map((row) => (
              <li key={row.key} className="order-row">
                <span className={`order-badge is-${row.status}`}>{COW_STATUS[row.status] ?? row.status}</span>
                <strong className="num">{row.what}</strong>
                <small>{row.meta}</small>
                <span className="order-row-link">{row.link && <a className="text-link" href={row.link} target="_blank" rel="noreferrer">Details ↗</a>}</span>
                <span className="order-row-action">{row.cancel && <CancelOrderButton busy={busy === `cancel:${row.id}`} onCancel={row.cancel} />}</span>
              </li>
            ))}
            {walletReady && ((!solana && cowOrders.data && !cowOrders.data.length) || (solana && jupOrders && !jupOrders.length)) && <li className="trade-empty">No orders yet. Set a price above to place one.</li>}
            {!walletReady && <li className="trade-empty">Connect a wallet to see your orders.</li>}
          </ul>
          {orderPages > 1 && (
            <nav className="order-pages" aria-label="Recent orders pages">
              <button type="button" className="text-link" disabled={orderPage === 0} onClick={() => setOrderPage((page) => Math.max(0, page - 1))}>← Newer</button>
              <span className="num">{orderPage + 1} / {orderPages}</span>
              <button type="button" className="text-link" disabled={orderPage >= orderPages - 1} onClick={() => setOrderPage((page) => Math.min(orderPages - 1, page + 1))}>Older →</button>
            </nav>
          )}
    </>
  );

  return (
    // The Swap ticket's Limit / DCA form: network picker in the head row, the form, then your orders.
    <div className="orders-bare console-main" hidden={!active}>
      <div className="console-main-head">
        <div className="trade-panel-head">
          {head}
          <NetworkPicker chains={selectableNetworks} current={selectableNetworks.find((chain) => chain.id === chainId)} onPick={changeChain} />
        </div>
      </div>
      {form}
      {walletReady && orderRows.length > 0 && (
        <section className="orders-bare-recent" aria-label="Your orders">
          <h3>Your orders{solana && <button type="button" className="text-link" disabled={busy === 'jup-list'} onClick={() => void loadJupiterOrders()}>{busy === 'jup-list' ? 'Loading…' : 'Refresh'}</button>}</h3>
          {recentOrders}
        </section>
      )}
    </div>
  );
}
