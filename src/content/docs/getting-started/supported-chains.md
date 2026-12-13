---
title: "Supported chains"
description: "Every network PicoSwap supports, and which features work on each one: swaps, limit orders, DCA and more."
section: "Getting started"
order: 3
---

PicoSwap supports every network Relay has switched on: 48 EVM networks plus Solana and Bitcoin, and 7 more you can send to. The list updates itself when Relay adds a network. You can swap on all of them; other features depend on the protocol behind them, as listed below.

## All supported networks

| Network | Type | Chain ID |
| --- | --- | --- |
| Abstract | EVM | 2741 |
| Arbitrum | EVM | 42161 |
| Arc | EVM | 5042 |
| Avalanche | EVM | 43114 |
| Base | EVM | 8453 |
| Berachain | EVM | 80094 |
| BNB | EVM | 56 |
| BOB | EVM | 60808 |
| Boba Network | EVM | 288 |
| Celo | EVM | 42220 |
| Cronos | EVM | 25 |
| Doma | EVM | 97477 |
| Elysium | EVM | 99901 |
| Ethereum | EVM | 1 |
| Flow EVM | EVM | 747 |
| Gensyn | EVM | 685689 |
| Gnosis | EVM | 100 |
| HyperEVM | EVM | 999 |
| Ink | EVM | 57073 |
| Katana | EVM | 747474 |
| Linea | EVM | 59144 |
| Manta Pacific | EVM | 169 |
| Mantle | EVM | 5000 |
| MegaETH | EVM | 4326 |
| Metis | EVM | 1088 |
| Mode | EVM | 34443 |
| Monad | EVM | 143 |
| Morph | EVM | 2818 |
| Mythos | EVM | 42018 |
| Optimism | EVM | 10 |
| Plasma | EVM | 9745 |
| Plume | EVM | 98866 |
| Polygon | EVM | 137 |
| Robinhood Chain | EVM | 4663 |
| Ronin | EVM | 2020 |
| Scroll | EVM | 534352 |
| Shape | EVM | 360 |
| Somnia | EVM | 5031 |
| Soneium | EVM | 1868 |
| Sonic | EVM | 146 |
| Stable | EVM | 988 |
| Tempo | EVM | 4217 |
| Unichain | EVM | 130 |
| World Chain | EVM | 480 |
| X Layer | EVM | 196 |
| Zircuit | EVM | 48900 |
| zkSync Era | EVM | 324 |
| Zora | EVM | 7777777 |
| Solana | Solana | |
| Bitcoin | Bitcoin | |

### Send-to networks

You can also **swap to** these networks from any network above. Pick the token on the receiving side, then paste your address on that network:

| Network | Notes |
| --- | --- |
| Hyperliquid | Paste an address on Hyperliquid |
| XRP | Paste an address on XRP |
| Lighter | Paste an address on Lighter |
| Eclipse | Paste an address on Eclipse |
| TON | Paste an address on TON |
| Robinhood Lighter | Paste an address on Robinhood Lighter |
| Tron | Paste an address on Tron |

Sending *from* these networks needs their own wallets, which PicoSwap doesn't connect yet.

## Which features work where

| Feature | Networks | Run by |
| --- | --- | --- |
| Swaps and bridges | All networks above | Relay |
| Limit orders on EVM | Ethereum, Base, Arbitrum, BNB Chain, Polygon, Avalanche, Linea, Ink, Plasma | CoW Protocol |
| Limit orders on Solana | Solana | Jupiter |
| DCA (recurring buys) | Solana | Jupiter |
| PicoSafety scores | All EVM networks and Solana (coverage varies by chain) | GoPlus, DEX Screener, on-chain data |
| Portfolio and Tracker | EVM and Solana wallets | Zerion and on-chain data |

### Swaps

Every network supports swaps. Pick a single chain to swap within it, or switch to cross-chain to move tokens between any two networks. Bitcoin has no Bitcoin-to-Bitcoin market, so it is available only in cross-chain swaps. See [Swaps](/docs/trading/swaps).

### Limit orders and DCA

On the nine EVM networks listed, limit orders run on CoW Protocol and cost no gas to place or cancel. On Solana, limit orders and DCA run on Jupiter. DCA is available on Solana only. See [Limit orders and DCA](/docs/trading/limit-orders-and-dca).

### PicoSafety coverage

PicoSafety reads GoPlus security data where GoPlus covers a chain. On EVM chains GoPlus doesn't cover, PicoSwap runs its own on-chain checks and shows a score only when enough of them return data. If a chain has no coverage, the report says so. See [PicoSafety](/docs/safety-and-discovery/picosafety).

## Wallets

There is no account. Connect your own wallets (EVM and Solana, several at once), or use email, Google or X and Privy makes you an EVM wallet. Bitcoin wallets can't connect yet. See [Connect your wallets](/docs/getting-started/connect-and-sign-in).

