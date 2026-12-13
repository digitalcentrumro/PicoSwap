---
title: "FAQ"
description: "Short answers to the most common questions about PicoSwap swaps, fees, invites, safety, alerts and self-hosting."
section: "Help"
order: 1
---

Short answers. Each one links to the page with the full details.

## The basics

### What is PicoSwap?

An open-source, non-custodial app for swapping tokens on one chain or across chains, with limit orders, DCA, token safety checks, wallet tracking and alerts. It is released under the MIT License, and anyone can run their own copy. See [Introduction](/docs/getting-started/introduction).

### Does PicoSwap hold my funds?

No. Swaps and orders are signed by your own wallets. If you use email, Google or X, Privy makes you wallets only you control: PicoSwap never sees their keys, and you can export them any time. See [Security](/docs/trust-and-security/security).

### Does PicoSwap have a token?

No. Any token using the PicoSwap or PICO name is not part of the project.

### Do I need an account?

No. PicoSwap has no accounts. Connect as many wallets as you like, or use email, Google or X and Privy makes you wallets.

- **Swaps:** from any connected wallet (EVM and Solana).
- **Watchlist, Tracker and alerts:** saved to your wallet. On another device, connect the same wallet.

See [Connect your wallets](/docs/getting-started/connect-and-sign-in).

### Which chains are supported?

Every network Relay supports: 48 EVM networks plus Solana and Bitcoin, and a few more you can send to. Other features vary by chain. See [Supported chains](/docs/getting-started/supported-chains).

## Swaps and fees

### How much does a swap cost?

| Swap | PicoSwap fee |
| --- | --- |
| Stablecoin to stablecoin, and bridges of majors and stablecoins | 0% |
| Major pairs (ETH, BTC, SOL, BNB, HYPE, POL, dollar stablecoins) | 0.05% |
| Everything else | 0.15% |

EVM limit orders cost 0.1%. Solana limit orders and DCA have no PicoSwap fee. Network and routing costs come on top and are shown in the quote. See [Fees](/docs/trading/fees).

### How does that compare with my wallet's swap?

MetaMask's published swap fee is 0.875% and Phantom's is 0.85%. On a $1,000 swap, that is $8.75 or $8.50, against $1.50 at most with PicoSwap.

### Who gets the fees?

The fee wallets set up by whoever runs the PicoSwap instance you are using. They can also change the fees; the ticket always shows the fee before you sign. There is no rewards program.

### Can I type a swap instead of filling in the ticket?

Yes. Write it in the **Type a swap** box on the ticket, for example "swap 0.5 ETH to USDC on Base". The ticket fills itself in. Nothing is sent until you check it and confirm in your wallet. The box handles swaps only; it doesn't give tips or picks.

### I have a token's contract address. How do I buy it?

Paste it into **Paste a token address to buy** at the top of the swap ticket. PicoSwap finds its network and sets it as the token to buy. If it exists on several networks, you pick one. See [Swaps](/docs/trading/swaps#the-ticket).

### What is "Add Gas" on a cross-chain swap?

Gas on arrival: a small amount of the destination chain's gas token added to what you receive, so you can make transactions there. It is only added if you tap **Add Gas**, you pay for it, and it is capped at $3. See [Swaps](/docs/trading/swaps#gas-on-arrival).

### Can I set a price and walk away?

Yes. Use limit orders on nine EVM chains and Solana, or DCA on Solana, from the **Limit** and **DCA** tabs of the swap ticket. See [Limit orders and DCA](/docs/trading/limit-orders-and-dca).

## Invites

### What do invites give?

Nothing in money or fees. An invite only records who invited whom. Neither you nor your friend gets a discount, payout or perk. See [Invites and Wrapped](/docs/alerts-and-community/profiles-and-wrapped#invite-friends).

### Where is my invite link?

Connect a wallet, then open **Wallets → Invite friends**. It copies your link with your invite code (`/?ref=PICO-…` on the site you are using).

## Safety

### Is a high PicoSafety score a guarantee?

No. It is a screening signal from available data, not an audit or advice. Missing checks earn no points, and some risks can't be detected. See [PicoSafety](/docs/safety-and-discovery/picosafety).

### Why is a token "Not rated"?

Less than 35% of the checks returned data, so a score wouldn't mean much. This is common for very new tokens or chains with little coverage.

### Does the AI give trading advice?

No. **Type a swap** and the token description in the chart's **About** only fill in tickets and explain in plain words. They never tell you to buy, sell or hold.

## Alerts

### How do I get alerts on my phone?

Connect a wallet, open **Notifications** (the bell on Tracker, or in **Wallets**), then turn on push notifications under **Phone & desktop**. On iPhone, add PicoSwap to your Home Screen first (iOS 16.4 or later). See [Alerts and notifications](/docs/alerts-and-community/alerts-and-notifications).

### Can I get alerts by email?

No. Alerts go by push notifications and browser pop-ups only.

## Help

### Where can I get help?

Check [Troubleshooting](/docs/help/troubleshooting). To report a bug or ask a question, open an issue on [GitHub](https://github.com/gd-moarph/PicoSwap/issues). For a security problem, follow `SECURITY.md` in the repository or use GitHub's private vulnerability reporting.

### Can I run my own PicoSwap?

Yes. PicoSwap is open source under the MIT License. The code and setup instructions are at [github.com/gd-moarph/PicoSwap](https://github.com/gd-moarph/PicoSwap).
