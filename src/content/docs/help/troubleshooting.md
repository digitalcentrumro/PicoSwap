---
title: "Troubleshooting"
description: "Fixes for stuck swaps, changed quotes, wallet connection and signature problems, approvals and iPhone notifications."
section: "Help"
order: 2
---

Find your problem below. If something looks broken for everyone, check the open issues on [GitHub](https://github.com/gd-moarph/PicoSwap/issues) first.

## My swap is stuck or pending

Cross-chain swaps usually settle quickly, but a busy network can slow them down.

1. Keep an eye on the progress shown on the ticket. Cross-chain progress is saved in your browser, so you can reload the page.
2. Check your wallet's transaction history, or **My Activity** (in **Wallets**).
3. If the progress says **Retrying**, Relay is trying the step again. Wait before doing anything.
4. If you see "This swap is taking longer than usual. Check Activity before trying again.", check your wallet history or My Activity before you retry, so you don't swap twice.
5. A swap that can't be filled is **Refunded** to you automatically.

If Relay couldn't complete an automatic refund, the tracker says so and shows a request ID. Keep that ID and the transaction hash, and contact whoever runs the PicoSwap instance you used, or open an issue on [GitHub](https://github.com/gd-moarph/PicoSwap/issues).

## The quote changed or the swap failed on price

Quotes move with the market. If you see "The price moved. Get a new quote and try again.", get a new quote. For volatile tokens, raise the maximum slippage in the swap settings or leave it on **Auto**; higher slippage can mean a worse price. See [Swaps](/docs/trading/swaps#quotes-and-slippage).

"Not enough balance for this swap and the network fee." means you need a little more of the token or of the chain's gas token.

## My wallet won't connect

- Unlock your wallet, refresh the page and try again.
- Select **Connect**. Wallets installed in your browser are listed first, and there is a search box.
- On a phone, choose WalletConnect, or open PicoSwap in your wallet app's built-in browser.
- Turn off other wallet extensions that may take over the connection.
- Make sure you are on the PicoSwap address you meant to open. Your wallet approves the site once: if a wallet in **Wallets** shows **Connect**, select it and approve in your wallet.

## The "Type a swap" box didn't fill the ticket

- Name the amount, both tokens and, if it matters, the network: "swap 50 USDC to SOL" or "swap 0.5 ETH to USDC on Base".
- "Unknown network" means the network name wasn't recognised. Pick it in the ticket instead.
- "Couldn't find that token or network" means the token wasn't found. Pick it in the ticket, or paste its address into **Paste a token address to buy**.
- The box only fills in swaps. Questions about what to buy get "Swaps only, no picks."

## Pasting a token address finds nothing

- "That isn't a token address" means the text isn't an EVM contract address or a Solana mint. Copy it again from the token's page.
- "Not found on a network PicoSwap swaps on" means no supported network lists it. Check the address with [PicoSafety](/docs/safety-and-discovery/picosafety) or the project's own site.

## The wallet signature is stuck or fails

The first time a wallet saves something (Watchlist, Tracker, notifications), it signs one message to prove it's yours. Wallets made from email, Google or X do it in the background.

| Message or symptom | What to do |
| --- | --- |
| Nothing happens after choosing a wallet | Open your wallet: the request may be waiting there |
| "Sign-in request expired" | Requests last 5 minutes. Try again |
| "Wallet signature could not be verified" | Sign with the same wallet and address you chose. Smart-contract wallets are checked on Base and Ethereum only |
| "Please wait before trying again" | Too many attempts in a short time. Wait a minute |
| A wallet is refused straight away | If the instance screens wallets, the address may appear on a sanctions list. See [Regions and restrictions](/docs/trust-and-security/regions-and-restrictions) |

The message is plain text starting with the address of the site you are on, followed by "wants you to sign in". If your wallet asks for a transaction or approval instead, reject it.

## My Watchlist, follows or alerts are missing

They are saved to the wallet that saved them. Connect that wallet. On a new device, your own wallet signs once more.

## Email, Google or X

Email, Google, X and passkey connections are run by Privy. If a code doesn't arrive, check your spam folder and request a new one. Use the same email, Google or X account each time to get the same wallet back.

## My wallet asks for an approval

Some tokens need a one-time approval before a swap or order can spend them. It costs a little gas, and your wallet asks you to approve it.

- **Limit orders on EVM** approve only the order's amount. If you see "Add a little ETH to pay the one-time approval fee", add some of the chain's gas token first.
- **Limit orders can't sell native ETH.** Use the wrapped version, such as WETH.

## Notifications don't arrive on iPhone

1. You need iOS 16.4 or later.
2. Add PicoSwap to your Home Screen from Safari (**Share**, then **Add to Home Screen**).
3. Open PicoSwap from the Home Screen icon, not a Safari tab.
4. Open **Notifications** (the bell icon), then **Phone & desktop**, then select **Turn on notifications** and allow them.
5. Select **Send a test**.

If they are blocked, allow notifications for PicoSwap in iPhone Settings, and check that the alert kind is switched on for this device.

**Expecting email alerts?** PicoSwap doesn't send alerts by email or chat apps. Turn on push notifications instead.

## Still stuck?

Use **Report a bug** in the footer, which opens the project's [GitHub issues](https://github.com/gd-moarph/PicoSwap/issues). Include the network, tokens and transaction hash. Issues are public, so never share your seed phrase or private keys: nobody working on PicoSwap will ever ask for them.
