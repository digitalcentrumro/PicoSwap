import { OrderBookApi, OrderKind, TradingSdk, type EnrichedOrder, type SupportedChainId } from '@cowprotocol/cow-sdk';
import { ViemAdapter } from '@cowprotocol/sdk-viem-adapter';
import { erc20Abi, formatUnits, type PublicClient, type WalletClient } from 'viem';
import { SWAP_FEES } from './fee-rules';
export { COW_CHAIN_IDS } from './order-networks';

/**
 * EVM limit orders through CoW Protocol: gasless, MEV-protected intents that fill when the price is
 * reached. PicoSwap's fee is attached as a CoW partner fee (volume-based) paid to the Operations wallet;
 * CoW keeps its own protocol share. Selling the native token needs its wrapped version (e.g. WETH).
 */
/** PicoSwap's CoW partner fee on a fill: 0.1% (lib/fee-rules.ts SWAP_FEES), paid by CoW in the sold token to Operations.
 *  Read when an order is placed (the order carries its own fee). */
export const limitOrderFeeBps = () => SWAP_FEES.limitOrderBps;
const PARTNER_FEE_RECIPIENT = (import.meta.env.PUBLIC_RELAY_OPERATIONS_FEE_RECIPIENT || '').trim();

const COW_NATIVE = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE' as const;
const toCowToken = (address: `0x${string}`) => (/^0x0{40}$/i.test(address) ? COW_NATIVE : address);

export function cowSdk(chainId: number, publicClient: PublicClient, walletClient?: WalletClient) {
  const adapter = new ViemAdapter({ provider: publicClient, ...(walletClient ? { walletClient } : {}) });
  return new TradingSdk({ chainId: chainId as SupportedChainId, appCode: 'PicoSwap' }, {}, adapter);
}

type OrderInput = {
  chainId: number;
  owner: `0x${string}`;
  sellToken: `0x${string}`;
  sellDecimals: number;
  buyToken: `0x${string}`;
  buyDecimals: number;
  sellAmount: bigint;
  buyAmount: bigint;
  validForSeconds: number;
  partiallyFillable: boolean;
  /** For readable messages, e.g. "USDC" and "Ink". */
  sellSymbol?: string;
  chainName?: string;
};

/** USDT on Ethereum rejects changing a non-zero allowance to another non-zero value. */
const RESET_FIRST = new Set(['1:0xdac17f958d2ee523a2206206994597c13d831ec7']);

/**
 * Checks the wallet can pay for the order, approves CoW's vault relayer for just what this order needs
 * (on top of what open orders already hold), then signs and posts the limit order. Returns the order id.
 * Nothing opens in the wallet when the balance or the approval fee isn't there.
 */
export async function placeCowLimitOrder(sdk: TradingSdk, publicClient: PublicClient, input: OrderInput, onStep?: (step: 'approve' | 'sign') => void) {
  const symbol = input.sellSymbol || 'this token';
  const where = input.chainName ? ` on ${input.chainName}` : '';
  const balance = await publicClient.readContract({ address: input.sellToken, abi: erc20Abi, functionName: 'balanceOf', args: [input.owner] });
  if (balance < input.sellAmount) {
    const have = Number(formatUnits(balance, input.sellDecimals));
    throw new Error(`You need ${formatUnits(input.sellAmount, input.sellDecimals)} ${symbol}${where}; this wallet has ${have.toLocaleString('en-US', { maximumFractionDigits: 6 })}.`);
  }
  const allowance = await sdk.getCowProtocolAllowance({ tokenAddress: input.sellToken, owner: input.owner });
  if (allowance < input.sellAmount) {
    // The approval is the only step that costs gas; make sure the wallet can pay it before asking.
    const native = publicClient.chain?.nativeCurrency.symbol || 'ETH';
    const [nativeBalance, gasPrice] = await Promise.all([publicClient.getBalance({ address: input.owner }), publicClient.getGasPrice().catch(() => 0n)]);
    if (nativeBalance === 0n || (gasPrice > 0n && nativeBalance < gasPrice * 70_000n)) {
      throw new Error(`Add a little ${native}${where} to pay the one-time approval fee for ${symbol}.`);
    }
    onStep?.('approve');
    const approve = async (amount: bigint) => {
      const hash = await sdk.approveCowProtocol({ tokenAddress: input.sellToken, amount });
      await publicClient.waitForTransactionReceipt({ hash: hash as `0x${string}` });
    };
    if (allowance > 0n && RESET_FIRST.has(`${input.chainId}:${input.sellToken.toLowerCase()}`)) await approve(0n);
    // Keep what open orders already rely on and add this order's amount.
    await approve(allowance + input.sellAmount);
  }
  onStep?.('sign');
  const result = await sdk.postLimitOrder({
    kind: OrderKind.SELL,
    sellToken: input.sellToken, sellTokenDecimals: input.sellDecimals,
    buyToken: toCowToken(input.buyToken), buyTokenDecimals: input.buyDecimals,
    sellAmount: input.sellAmount.toString(), buyAmount: input.buyAmount.toString(),
    validTo: Math.floor(Date.now() / 1000) + input.validForSeconds,
    partiallyFillable: input.partiallyFillable,
    ...(/^0x[a-fA-F0-9]{40}$/.test(PARTNER_FEE_RECIPIENT) ? { partnerFee: { volumeBps: limitOrderFeeBps(), recipient: PARTNER_FEE_RECIPIENT } } : {}),
  } as never);
  return result.orderId;
}

export async function listCowOrders(chainId: number, owner: string): Promise<EnrichedOrder[]> {
  const api = new OrderBookApi({ chainId: chainId as SupportedChainId });
  return api.getOrders({ owner, limit: 50, offset: 0 });
}

export function cowOrderLink(chainId: number, orderUid: string) {
  return new OrderBookApi({ chainId: chainId as SupportedChainId }).getOrderLink(orderUid);
}

export async function cancelCowOrder(sdk: TradingSdk, orderUid: string) {
  return sdk.offChainCancelOrder({ orderUid });
}
