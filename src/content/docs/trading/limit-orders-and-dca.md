---
title: "Limit orders and DCA"
description: "Place limit orders on EVM chains with CoW Protocol and on Solana with Jupiter, or spread a buy over time with DCA."
section: "Trading"
order: 3
---

A limit order buys or sells when the price reaches a level you set. DCA (dollar-cost averaging) splits one buy into several smaller buys on a schedule. Both run on their own once placed, so you can close the app.

On [Swap](/), choose **Limit** or **DCA** at the top of the swap ticket, then pick a network. Your orders appear under the ticket.

You can also start an order from a token elsewhere in the app. **Limit** and **DCA** buttons appear on tokens in Watchlist and Portfolio, and on trades in the Tracker feed. They open the ticket with the token filled in. DCA buttons appear only for Solana tokens.

Orders are signed by your own connected wallet. There is no account.

## Where they run

| Network | Limit orders | DCA | Run by |
| --- | --- | --- | --- |
| Solana | Yes | Yes | Jupiter |
| Ethereum, Base, Arbitrum, BNB Smart Chain, Polygon, Avalanche, Linea, Ink, Plasma | Yes | No | CoW Protocol |

PicoSwap does not execute these orders. They are signed instructions carried out by CoW Protocol solvers or by Jupiter. Orders may fill late, partly or not at all.

## Fees

| Order | PicoSwap fee |
| --- | --- |
| Limit order on EVM (CoW Protocol) | 0.1%, taken by CoW Protocol only when the order fills |
| Limit order on Solana (Jupiter) | None |
| DCA on Solana (Jupiter) | None |

Jupiter's own fees may apply. See [Fees](/docs/trading/fees#orders).

## Limit orders on EVM (CoW Protocol)

1. Choose the token to sell and the token to buy.
2. Enter the amount to sell, or use **25%**, **50%**, **75%** or **Max** to size it from your balance.
3. Set the limit price. It starts at the current market price. Use **Market** to reset it, or a quick target: −10%, −25%, −50% or −80% when you buy, and 2×, 3×, 5× or 10× when you sell.
4. Choose how long the order stays open: 1, 7, 30 or 90 days.
5. Select **Place limit order** and confirm in your wallet.

The price reads the way traders read it. Against a stablecoin it is a dollar price, for example "Buy ETH when its price drops to $1,750". Against another token it reads "Buy ETH when 1 ETH =" followed by the price in that token. The ticket tells you whether the order fills when the price drops to your level or rises to it, and how far your price is from the current one.

Orders can fill in parts as the price is reached.

Good to know:

- **No gas to place or cancel.** Orders are signed messages, protected from MEV.
- **One approval, only for this order.** If the token isn't approved yet, your wallet asks you to approve it first. The approval covers only this order's amount, added to what your open orders already use, never an unlimited amount. It is the only step that costs gas.
- **ERC-20 tokens only.** To sell a native token such as ETH, use its wrapped version (WETH).

If you don't have enough of the token, or not enough gas for the approval, PicoSwap tells you before anything is signed.

## Limit orders on Solana (Jupiter)

1. Choose the tokens. The ticket starts on selling SOL for USDC; flip it to buy.
2. Enter the amount, or use **25%**, **50%**, **75%** or **Max**. When you sell SOL, Max keeps 0.01 SOL in your wallet for network fees.
3. Enter the trigger price in USD, or use **Market** and the same quick targets as on EVM. When you sell USDC, the order buys when the token drops to that price or lower. When you sell a token, it sells when the price reaches that level or higher.
4. Choose an expiry: 1, 7, 30 or 90 days.
5. Select **Place limit order** and confirm in your wallet.

The minimum order is **$5**. The tokens for your order wait in a vault you control and come back to you if you cancel.

## DCA on Solana (Jupiter)

1. Select **DCA** on the swap ticket.
2. Enter the total amount to spend and choose the token to buy.
3. Set the number of buys (2 to 100) and how often: hourly, daily or weekly.
4. Select **Start DCA** and confirm in your wallet.

| DCA rule | Value |
| --- | --- |
| Minimum per buy | $50 |
| Number of buys | 2 to 100 |
| Intervals | Hourly, daily, weekly |

The ticket shows the amount per buy as you type. DCA buys run on schedule whatever the price.

## Seeing and cancelling your orders

Choose **Limit** or **DCA** on the swap ticket on [Swap](/). With a wallet connected, your orders appear under the ticket in **Your orders**, for the network you have selected, newest first and three at a time (**Older →** and **← Newer** move between pages). Open orders have a cancel button.

- **CoW orders** show their status (Active, Filled, Cancelled or Expired) and a **Details** link to CoW's explorer. Cancelling is free and needs only a signature from your wallet.
- **Jupiter orders** show the amounts and type. Cancelling needs one Solana transaction, and unfilled tokens return to your wallet. Use **Refresh** to reload the list.

Keep enough balance and approval for open orders. If you spend the tokens elsewhere, an order can't fill.

Every order also appears in **My Activity** (in **Wallets**), for the wallets connected on this device. Filter by **Limit orders** or **DCA** to see whether each one is open, filled, partly filled, cancelled or expired, and export the list as a CSV file.

## Restrictions

Jupiter's own location rules apply to Solana limit orders and DCA, including the United States, China, Singapore and the other places listed in Jupiter's terms. See [Regions and restrictions](/docs/trust-and-security/regions-and-restrictions).
