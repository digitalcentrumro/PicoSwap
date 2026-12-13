---
title: "Swaps"
description: "How swaps and bridges work on PicoSwap: the swap ticket, pasting a token address, typing a swap, the chart, slippage and gas on arrival."
section: "Trading"
order: 1
---

The swap ticket on [Swap](/) swaps tokens on one chain or moves them between chains in one step. Swaps are routed through Relay and signed by your own wallet. There is no account: connect as many wallets as you like.

## Single-chain and cross-chain

| Mode | What it does | Example |
| --- | --- | --- |
| Single chain | Both tokens are on the same network | USDC to ETH on Base |
| Cross-chain | The tokens are on different networks; Relay bridges and swaps in one flow | SOL on Solana to USDC on Arbitrum |

Pick a network in the network menu at the top of the ticket for a single-chain swap, or pick **Cross-chain** to choose any token on any network in the token pickers. Bitcoin is available only as part of a cross-chain swap. See [Supported chains](/docs/getting-started/supported-chains) for the full list.

### Sending to Tron, TON, XRP, Hyperliquid and more

You can also swap to networks you can't connect a wallet for, such as Tron, TON, XRP or Hyperliquid. Choose that network on the Buy side and enter the address that should get the tokens. These networks work only as a destination.

## The ticket

From top to bottom:

| Part | What it does |
| --- | --- |
| **Paste a token address to buy** | Paste a contract address or Solana mint. PicoSwap finds the network it lives on and makes it the Buy token. If it exists on several networks, pick one from the list (verified and most-traded first) |
| **Swap · Limit · DCA** | Switches between a swap, a [limit order or DCA](/docs/trading/limit-orders-and-dca) |
| Network menu | One network, or **Cross-chain** |
| **Type a swap** | Write a swap in words, such as "swap 0.5 ETH to USDC on Base", and the ticket fills itself in |
| $50 · $100 · $500 · Max | Quick amounts to sell |
| Sell and Buy | The tokens and amounts. The page opens on 1 SOL → USDC |
| **Reset swap** | Clears the ticket |
| Fee line | **Swap fee** and **Network and route** costs, in dollars |

Pasting an address or typing a swap only fills in the ticket. Nothing happens until you review it and confirm in your wallet. Relay may show its own warning on a token it hasn't verified.

**Type a swap** handles swaps only. Ask it what to buy and it answers "Swaps only, no picks."

## Making a swap

1. [Connect your wallet](/docs/getting-started/connect-and-sign-in). Connect an EVM wallet and a Solana wallet to swap between EVM chains and Solana.
2. Choose the tokens and enter an amount.
3. Check the fee line: the swap fee and the network and route costs.
4. Start the swap and confirm it in your wallet. Some tokens need a one-time approval first.
5. Follow progress on the ticket until it shows the swap is complete.

Always check the token address, network and amount before you start a swap. Transactions are generally irreversible once confirmed.

## The chart

The chart of the token you're swapping sits beside the ticket. **Hide chart** closes it; **Chart** on the ticket's left edge opens it again.

- **Line** or **Candles**, and **Live**, **1D**, **1W**, **1M** or **1Y**. A token younger than the period shows "since launch".
- **About:** what the token is, in two or three plain sentences (written by AI from the token's own listing), its links and its contract address.
- **Metrics:** 24h volume, liquidity and market cap.
- The **PicoSafety Rating**: select it for the full [PicoSafety](/docs/safety-and-discovery/picosafety) report.

## Quotes and slippage

Quotes are live and can change before you swap as prices and liquidity move. If the price moves too far before the swap settles, the swap doesn't go through and you see "The price moved. Get a new quote and try again."

Slippage is set to **Auto** by default, which adjusts it for each quote. To set your own maximum, open the settings next to the network menu:

- Presets: 0.1%, 0.5%, 1% or 2%.
- Or enter your own value.

Your choice is saved in your browser. A higher slippage makes a swap more likely to fill but can give you a worse price.

## Fees in the quote

| Swap | PicoSwap fee |
| --- | --- |
| Stablecoin to stablecoin, and bridges of majors and stablecoins | 0% |
| Major pairs | 0.05% |
| Everything else | 0.15% |

When a swap carries no PicoSwap fee, the ticket says "No PicoSwap fee on this swap." Router, bridge and network costs are shown separately. See [Fees](/docs/trading/fees).

## Protection from MEV

Bots can try to trade around a swap they see waiting to be processed ("sandwich" attacks). PicoSwap limits this:

- **Every swap** has a maximum slippage. If the price moves past it, the swap fails instead of filling at a worse price.
- **Cross-chain swaps** are delivered on the other chain by Relay, which sends them through MEV protection.
- **Limit orders** run on CoW Protocol, which is protected from MEV by design.

An EVM wallet you bring (MetaMask, Rabby…) sends its swaps through its own network connection, with its own protection settings. On Base, Arbitrum and most other layer-2 networks there is no public queue of waiting transactions, so this kind of attack is rare there.

## Gas on arrival

When you swap to an EVM chain where you have no gas, the ticket offers **Add Gas**. Tap it to receive a small amount of that chain's gas token with your swap.

- It is never added unless you choose it, and you can remove it again.
- You pay for it: its cost is part of the quote. It is capped at $3.
- It only applies to cross-chain swaps to an EVM chain, and not when the token you are buying is already that chain's gas token.

## Gasless USDC bridging

Cross-chain swaps that start from USDC on an EVM chain can use a permit signature instead of a transaction. Your wallet signs a message, and the solver pays the gas on the source chain, so you don't need ETH or another gas token to move your USDC. Relay and network costs still appear in the quote.

## Buy crypto

No crypto yet? Open **Wallets** (top right) and select **Buy crypto**. Checkout comes from Privy, PicoSwap's wallet provider, and its payment partners. PicoSwap never sees your card or bank details.

## Your swap history

Your wallet's own history lists every swap. **Wallets → My Activity** lists the swaps, limit orders and DCA orders of the wallets connected on this device, with filters and a CSV export. See [Portfolio, Watchlist and Tracker](/docs/safety-and-discovery/portfolio-and-tracker#my-activity).

If a swap seems stuck, see [Troubleshooting](/docs/help/troubleshooting).

## Watch out for fake tokens

PicoSwap has no token. If you search for a token named PicoSwap or PICO, the app warns you that it is not part of the project.
