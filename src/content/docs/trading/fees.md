---
title: "Fees"
description: "PicoSwap's fees for swaps, bridges, limit orders and DCA, all shown before you sign."
section: "Trading"
order: 2
---

PicoSwap charges a small fee on swaps and EVM limit orders. You see it before you sign. Bridges, stablecoin swaps, Solana limit orders and DCA have no PicoSwap fee.

## Swap fees

| Swap | PicoSwap fee |
| --- | --- |
| Bridge: the same major asset or stablecoin on both sides (ETH → ETH across chains, ETH → WETH) | 0% |
| Stablecoin to stablecoin | 0% |
| Major pair | 0.05% |
| Everything else, including bridging other tokens | 0.15% |

### Major pairs

A major pair is a swap where both sides are major assets, or one side is a major asset and the other is a verified USD stablecoin. The major assets are:

ETH, BTC, SOL, BNB, HYPE and POL, and their common forms (WETH, WBTC, cbBTC, tBTC, BTCB, WSOL, WBNB, WHYPE, WPOL, MATIC, WMATIC).

Examples: ETH to USDC, WBTC to SOL, SOL to USDT. The ticket's **Swap fee** shows the fee that applies.

### Bridges and stablecoins

No PicoSwap fee applies when both sides are the same major asset, on one chain or across chains (ETH to WETH, BTC to cbBTC), or when you swap one dollar stablecoin for another (USDC to USDT). Bridging any other token (LINK on Ethereum to LINK on Base, for example) costs 0.15%. Both tokens must be verified by Relay, so a look-alike token never qualifies. The stablecoins that count are:

USDC, USDC.e, USDbC, USDT, USDT0, USD₮0, USDT.e, DAI, USDS, USDe, PYUSD, FDUSD, USD1, USDG, TUSD, USDP, GHO, crvUSD, LUSD, FRAX, frxUSD, RLUSD, USDB, USDH and AUSD.

Yield-bearing and non-USD stablecoins (such as sUSDe or EURC) are not included.

## Orders

| Product | PicoSwap fee | Notes |
| --- | --- | --- |
| Limit orders on EVM (CoW Protocol) | 0.1% | Taken by CoW Protocol only when the order fills |
| Limit orders on Solana (Jupiter) | None | Jupiter's own fees may apply |
| DCA on Solana (Jupiter) | None | Jupiter's own fees may apply |

## Where the fee goes

PicoSwap is open source, and anyone can run their own copy. Each PicoSwap fee goes to the fee wallets set up by whoever runs the instance you are using. None of it is paid out to traders or inviters.

The fees on this page are the defaults in the code. Whoever runs an instance can change them. The ticket always shows the fee that applies before you sign.

## Costs on top of the PicoSwap fee

Relay, bridges, DEXs and networks charge their own costs, such as gas, bridge fees and price impact. These are shown in the quote where available before you swap. If you add gas on arrival to a cross-chain swap, its cost is also in the quote. See [Swaps](/docs/trading/swaps#gas-on-arrival).

Some routes may be gasless, such as cross-chain swaps from USDC on an EVM chain, which use a permit signature.

## Compared with other apps

### A $100 swap

| Swap through | Fee |
| --- | --- |
| PicoSwap, stablecoins or a bridge of a major asset | $0 |
| PicoSwap, major pair | $0.05 |
| PicoSwap, any other token | $0.15 |
| FOMO | $0.50 |
| Phantom | $0.85 |
| MetaMask | $0.88 |
| Coinbase Wallet | up to $1.00 |

Published swap fees, checked 4 December 2026. Network costs apply in every case.
