---
title: "Portfolio, Watchlist and Tracker"
description: "See your balances and profit and loss across EVM chains and Solana, keep tokens in lists, and follow other wallets with a live trade feed and alerts."
section: "Safety & discovery"
order: 3
---

Portfolio shows what your wallets hold across EVM chains and Solana, with profit and loss. Watchlist keeps tokens in lists to come back to. Tracker lets you follow any wallet, watch its trades as they land and get an alert when it moves.

## Portfolio

Portfolio lives in **Wallets**, the window that opens from the top right. [/portfolio](/portfolio) opens it straight away.

It adds up every wallet connected on this device. To add another wallet, connect it from **Wallets**.

### What you see

- **Net worth** and how much it changed today.
- **Total PnL**, split into **Realized** (closed trades) and **Unrealized** (open holdings), and the percentage gain on what was invested.
- **Chains:** how the value is spread across chains.
- **Holdings:** each token with its chain, price, balance, value, 24h change and its own PnL.

Use **Search tokens** to find a token. **Hide small** is on by default and hides balances under $1. You can sort the holdings by price, balance, value, 24h change or PnL.

### Actions on a holding

| Button | What it does |
| --- | --- |
| **Trade** | Opens the swap ticket with that token |
| **Limit** | Opens a limit order for that token, on Solana and on the EVM chains CoW Protocol supports. Native coins such as ETH can't be sold with a limit order; swap them to WETH or USDC first |
| **DCA** | Opens a DCA order, for Solana tokens only |

A button that doesn't apply to a token is greyed out, and hovering over it tells you why. See [Limit orders and DCA](/docs/trading/limit-orders-and-dca).

Holdings and PnL come from Zerion. Holdings load fresh each time you open Portfolio or come back to the window; PnL updates every 10 minutes. Third-party data can be delayed, incomplete or wrong, and PnL is estimated from the trade history the provider can see, so it may be incomplete for older wallets.

## My Activity

**Wallets → My Activity** (or [/activity](/activity)) lists the swaps, limit orders and DCA orders you placed through PicoSwap. It covers the wallets connected on this device.

- Filter by type: **Swaps**, **Limit orders** or **DCA**.
- Choose a period: this or last month, quarter or year, or your own date range (in UTC).
- **Export** saves what you see as a CSV file, for your records or taxes.

## Watchlist

Open [Watchlist](/watchlist) and [connect a wallet](/docs/getting-started/connect-and-sign-in) to keep tokens in named lists. Lists are saved to that wallet: the first time, it signs one message to prove it's yours. On another device, connect the same wallet to see them.

- Add a token by pasting its address into **Paste a token address to add**. If it exists on several networks, pick one.
- Each token shows its live price, 24h change, market cap, liquidity, 24h volume, last-hour buys and sells and pair age, with **Trade**, **Limit** and **DCA**.
- You can have up to **5** lists of up to **30** tokens each. Rename or delete a list any time.
- Share a list by link. Someone who opens it sees it read-only and can **Save** a copy.

## Tracker

Open [Tracker](/tracker) and [connect a wallet](/docs/getting-started/connect-and-sign-in) to follow wallets. Follows are saved to your wallet, like Watchlist lists.

### Following a wallet

1. Paste an EVM or Solana address into the box at the top.
2. Optionally give it a name, up to 40 characters. Only you see it.
3. Select **Follow**.

Your followed wallets are listed under **Following**. You can follow up to **8** wallets. Each wallet has an alert switch and an unfollow button. Following a wallet uses public on-chain information only; the wallet owner isn't notified.

### The live feed

The feed lists recent buys, sells and sends from the wallets you follow, newest first: which token, the dollar amount where known, and when. It updates every 30 seconds. Filter it by **All**, **Buys**, **Sells** or **Transfers**, or select a wallet's name to see only its activity. Tokens a wallet receives are not shown.

Each trade links to its transaction on a block explorer. Next to it you can:

- **Trade:** open the swap ticket with that token;
- **Limit order:** buy the token at your price, on Solana and on the EVM chains CoW Protocol supports;
- **DCA:** buy the token over time, on Solana only;
- **Safety check:** open the [PicoSafety](/docs/safety-and-discovery/picosafety) report for that token.

Some chains report trades instantly; Tracker lists which ones. Other chains are checked every few minutes. Trade history in Tracker is kept for 30 days.

### Alerts for followed wallets

Turn on alerts for a wallet, then choose where they go with the bell on the Tracker page:

| Channel | How it works |
| --- | --- |
| Phone and desktop notifications | Push notifications, even when PicoSwap is closed |
| Browser pop-ups | Shown while the Tracker page is open in your browser |

You get an alert every time a followed wallet buys or sells, and when it sends $50 or more. Received tokens never alert, and you only hear about trades made after you followed the wallet.

When a followed wallet buys a token on Solana, Ethereum, Base, Arbitrum, BNB Chain or Polygon, the instant alert carries a **Copy this buy** link. It opens the swap ticket with that token selected. Nothing happens until you review the swap and start it yourself.

See [Alerts and notifications](/docs/alerts-and-community/alerts-and-notifications) to set each channel up.

## Privacy

The wallets you follow, their labels and your watchlists are saved to your wallet until you remove them. Tracker trade history is deleted after 30 days. Wallet addresses you view or follow are sent to the data providers PicoSwap uses to load holdings and activity.

Following or copying another wallet is not investment advice, and past results don't predict future returns.
