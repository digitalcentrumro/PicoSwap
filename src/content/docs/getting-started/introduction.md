---
title: "Introduction"
description: "What PicoSwap is: an open-source app for token swaps on 50+ networks from your own wallet, with limit orders, DCA, token safety checks and wallet tracking."
section: "Getting started"
order: 1
---

PicoSwap is an open-source app for swapping tokens on 50+ networks from your own wallet. The fee is shown before you sign.

PicoSwap is released under the MIT License. The source code is at [github.com/gd-moarph/PicoSwap](https://github.com/gd-moarph/PicoSwap), and anyone can run their own copy of it.

PicoSwap is non-custodial: it never holds your funds.

## What you can do

| Feature | What it does | Where |
| --- | --- | --- |
| Swaps | Swap on one chain or bridge between chains, routed through Relay, on 50+ networks | The swap ticket on [Swap](/) |
| Paste a token address | Paste a contract address and the ticket finds its network and sets it as the token to buy | The top row of the swap ticket |
| Type a swap | Write a swap in words ("swap 0.5 ETH to USDC on Base") and the ticket fills itself in | The box under Swap · Limit · DCA |
| Limit orders and DCA | Set a price and let the order fill on its own, or spread a buy over time | Limit and DCA tabs on the swap ticket |
| Chart | The chart of the token you're swapping, with what the token is | Beside the ticket (**Hide chart** / **Chart**) |
| Portfolio | What your connected wallets hold, across chains, with PnL | **Wallets** (your address, top right), or [Portfolio](/portfolio) |
| Watchlist and Tracker | Keep tokens in lists; follow other wallets' trades | [Watchlist](/watchlist), [Tracker](/tracker) |
| PicoSafety | Check a token's risk score (0 to 100) before you buy | [PicoSafety](/picosafety) |
| Alerts | Push alerts when wallets you follow trade | [Alerts](/docs/alerts-and-community/alerts-and-notifications) |

The header has **Swap**, **PicoSafety**, **Watchlist**, **Tracker** and **Docs**.

## Wallets

- There is **no account**. You **connect** as many wallets as you like, or use email, Google or X and Privy makes you wallets only you control.
- You **swap** from any connected wallet (EVM and Solana).
- Watchlist, Tracker follows and notifications are saved to your wallet. On another device, connect the same wallet.

See [Connect your wallets](/docs/getting-started/connect-and-sign-in).

## Who does what

PicoSwap is an interface to third-party protocols: Relay routes swaps and bridges, CoW Protocol fills limit orders on EVM networks and Jupiter handles limit and DCA orders on Solana. Privy connects wallets and makes wallets for email, Google and X users.

- Every transaction, order and approval is signed by your wallet.
- PicoSwap never sees the key of a wallet made from email, Google or X. You can export it any time.
- PicoSwap never asks for your seed phrase or private keys.

Read more in [Security](/docs/trust-and-security/security).

## Low fees, shown first

| Swap | PicoSwap fee |
| --- | --- |
| Stablecoin swaps, and bridges of majors and stablecoins | 0% |
| Major pairs (ETH, BTC, SOL, BNB, HYPE, POL, dollars) | 0.05% |
| Everything else | 0.15% |

For comparison, MetaMask's swap fee is 0.875% and Phantom's is 0.85%. See [Fees](/docs/trading/fees).

These are the default fees in the code. Whoever runs a PicoSwap instance can change them, and the ticket always shows the fee that applies.

## Token

PicoSwap has no token. Any token using the PicoSwap or PICO name is not part of the project.

## Next steps

1. [Connect a wallet](/docs/getting-started/connect-and-sign-in).
2. Check the [supported chains](/docs/getting-started/supported-chains).
3. Make your first [swap](/docs/trading/swaps).
