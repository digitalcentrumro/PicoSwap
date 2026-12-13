---
title: "Connect your wallets"
description: "No account and no sign-in: connect any number of wallets, or use email, Google or X and get wallets only you control."
section: "Getting started"
order: 2
---

PicoSwap has no accounts. Select **Connect** (top right, or on the swap ticket) and add a wallet. You can connect as many as you like.

- **Your own wallet:** MetaMask, Phantom, Solflare, Rabby, Coinbase Wallet, OKX, Backpack, Rainbow, WalletConnect and more.
- **Email, Google, X or a passkey:** Privy makes you an EVM wallet, shown as **PicoSwap EVM**. Only you control it, and you can export its key any time. To swap from Solana, connect a Solana wallet such as Phantom or Solflare as well.

## What your wallets do

- **Swaps:** swap from any connected wallet. Connect an EVM wallet and a Solana wallet together, so a cross-chain swap uses the right wallet on each side.
- **Orders:** limit orders and DCA are signed by the connected wallet on that network.
- **Invites:** each wallet has its own invite code. See [Invites and Wrapped](/docs/alerts-and-community/profiles-and-wrapped#invite-friends).

## The one signature

The first time a wallet saves something (a Watchlist list, a Tracker follow, notifications), it signs one message to prove it's yours. It costs no gas and approves nothing. Wallets made from email, Google or X do this in the background.

Your Watchlist, Tracker follows and notifications are saved to that wallet. On another device, connect the same wallet to see them. Your own wallet signs once more on that device.

**Wallets** shows **Verified** once a wallet has signed. **Verify** asks for the signature straight away.

## The Wallets window

Once a wallet is connected, your address in the top right opens **Wallets**:

| Part | What's there |
| --- | --- |
| Top row | **Deposit** and **Withdraw** (with a PicoSwap wallet: move money into it, or out to any address), **Buy crypto**, **Connect wallet** |
| Portfolio | Holdings and PnL across chains, for every connected wallet |
| **Connected** | Every connected wallet, with **Disconnect**. **Export** saves a copy of the key of a PicoSwap wallet |
| **Invite friends** | Copies your invite link |
| **Notifications** | Push alerts on this device |
| **My Activity** | Swaps, limit orders and DCA of the connected wallets |
| **Wrapped 2026** | Your year of swaps on PicoSwap |

**Disconnect all** disconnects every wallet on this device.

## Troubleshooting

- **The wallet window doesn't open:** allow pop-ups for the site you are on and check that the wallet extension is unlocked.
- **A wallet doesn't show:** connect it again from **Wallets**; wallets approve each site once.
- **Your Watchlist or follows are missing:** connect the wallet that saved them.
- **Bitcoin wallets** can't connect yet. Bitcoin is available as the paying side of cross-chain swaps.
