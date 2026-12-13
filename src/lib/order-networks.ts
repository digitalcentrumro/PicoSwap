import { RELAY_SOLANA_CHAIN_ID } from './chain-registry';

/** CoW-enabled EVM networks configured for PicoSwap Limit orders. Robinhood Chain is excluded until CoW launches it. */
export const COW_CHAIN_IDS = [1, 8453, 42161, 56, 137, 43114, 59144, 57073, 9745] as const;

/** Solana supports Jupiter Limit orders and DCA; the configured CoW EVM networks support Limit orders. */
export const LIMIT_ORDER_CHAIN_IDS = [RELAY_SOLANA_CHAIN_ID, ...COW_CHAIN_IDS] as const;

export function isSupportedOrderChainId(chainId: number) {
  return (LIMIT_ORDER_CHAIN_IDS as readonly number[]).includes(chainId);
}
