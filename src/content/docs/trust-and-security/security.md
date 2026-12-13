---
title: "Security"
description: "How PicoSwap keeps you in control of your funds, what you sign and why, what nobody will ever ask for, and how to avoid scams and phishing."
section: "Trust & security"
order: 1
---

PicoSwap is non-custodial: your funds stay in your wallets and only you can sign for them. Below: what PicoSwap can and can't do with your wallet, and how to spot scams that use its name.

## You stay in control

- **PicoSwap never holds your funds or private keys.** Swaps, bridges and orders are carried out by Relay, CoW Protocol and Jupiter, and every one starts with a signature from your wallet.
- **There are no PicoSwap accounts.** You connect your own wallets (MetaMask, Phantom and others). Your wallet shows its own window for every signature, as usual.
- **A wallet made from email, Google or X is yours.** Privy makes it. Its key is kept in Privy's secure key system, and PicoSwap never sees it. It signs with no separate window. Use **Export** in **Wallets** to keep a copy of the key or use it in another wallet.
- **Nobody working on PicoSwap will ever ask for your seed phrase or private keys.** Not in the app, not in a GitHub issue, not by email or in a direct message. Anyone who asks is a scammer.
- **Be wary of anyone who messages you first** asking you to connect a wallet or "validate", "sync" or "claim" anything.

## What you sign, and why

| What you sign | What it does | Moves funds? |
| --- | --- | --- |
| Wallet proof (once per wallet and device) | Proves the wallet is yours, so it can save Watchlist, Tracker and notifications | No |
| Token approval | Lets a protocol spend a token for a swap or order | Not by itself |
| Swap or bridge transaction | Executes the swap you reviewed | Yes |
| Permit signature (USDC bridging) | Authorizes Relay to move that USDC for that cross-chain swap | Yes, for that swap |
| Limit order (CoW) | A signed order that fills only at your price | Only when it fills |

### The wallet proof

There is no sign-in. The first time a wallet saves something (a Watchlist list, a Tracker follow, notifications), it signs a plain text message, not a transaction. It costs no gas and grants no approval. It always starts with the address of the site you are on, followed by `wants you to sign in`. This is the standard format your wallet can check against the site you are on. Wallets made from email, Google or X sign it in the background. If your wallet shows a transaction or an approval when you expect this message, reject it. See [Connect your wallets](/docs/getting-started/connect-and-sign-in).

### Approvals

PicoSwap's own approval steps ask only for what the action needs:

- **Limit orders on CoW Protocol** approve only the order's amount, on top of what your open orders already use.

Your wallet shows the amount on every approval request: check it before you confirm. Review old approvals from time to time with a token approval checker.

## Open source and self-hosted

PicoSwap is open source under the MIT License. The source code is at [github.com/gd-moarph/PicoSwap](https://github.com/gd-moarph/PicoSwap). Anyone can read it, and anyone can run their own copy.

That also means anyone can put a copy online, including a changed one. Use an instance you trust, check the address bar before you connect a wallet, and bookmark the address you use. PicoSwap has no chat bot, browser extension or app-store app: any that claims to be PicoSwap is not part of the project.

PicoSwap does not send money, airdrops or refunds to traders. Anything that claims to come from PicoSwap and asks you to sign, connect or pay to receive funds is a scam.

**Nobody working on PicoSwap will ever:**

- message you first, on X, Discord, email or any chat app;
- ask for your seed phrase, private key or a screenshot of your wallet;
- ask you to "validate", "sync", "rectify" or "migrate" a wallet;
- ask you to send funds to receive a refund or support;
- offer you a token, presale or airdrop in a private message.

Anyone doing these is impersonating the project.

## Sanctions screening

Whoever runs an instance can turn on sanctions screening of wallets. When it is on, wallet addresses are screened against sanctions lists, starting with the US Treasury's (OFAC) list of sanctioned crypto addresses, and a listed address can't be used. See [Regions and restrictions](/docs/trust-and-security/regions-and-restrictions#sanctions-screening-of-wallets).

## Token

PicoSwap has no token. Any token using the PicoSwap or PICO name is not part of the project, and anyone selling or promoting one is not acting for PicoSwap.

The app warns you if you search for a token with the PicoSwap name.

## Avoiding phishing

- Check the address bar before you connect a wallet or sign anything.
- Never share the key you export from a wallet made from email, Google or X. Anyone with it controls the wallet.
- Don't click "claim", "airdrop" or "migration" links in DMs, replies or ads.
- Ignore anyone offering support in private messages. Ask for help only in public [GitHub issues](https://github.com/gd-moarph/PicoSwap/issues), and never post keys there.
- Read every wallet prompt. The wallet proof never asks for an approval or a transaction.
- Check token contract addresses with [PicoSafety](/docs/safety-and-discovery/picosafety) before you buy. Copies of popular tokens are common.
- Use a separate wallet for trying new tokens, and keep long-term funds elsewhere.

## Third-party risk

Relay, CoW Protocol, Jupiter, Privy, wallets, networks and data providers are run by others. Their smart contracts and bridges can have bugs or be exploited, and PicoSwap doesn't control them. Transactions are generally irreversible once confirmed.

### Services PicoSwap uses

| Service | What it does |
| --- | --- |
| Relay | Swap and bridge routing |
| Privy | Wallet connections, and wallets for email, Google and X |
| WalletConnect | Wallet connections |
| Jupiter | Solana limit orders and DCA |
| CoW Protocol | Gasless limit orders on EVM chains |
| Alchemy, Helius | Blockchain data and wallet alerts |
| GoPlus | Token security data |
| Zerion | Portfolio data |
| DEX Screener, CoinGecko, GeckoTerminal | Market data |
| OpenRouter | The AI helpers |

### AI helpers

**Type a swap** and the token description in the chart use an AI model through OpenRouter. What you type in them is sent to it, so don't type personal details. The AI explains and fills in tickets; it never signs anything and never gives advice.

## Audits of the protocols PicoSwap uses

PicoSwap has no smart contracts of its own. Your trades run on these protocols, and each one publishes its own security audits:

| Protocol | What it does in PicoSwap | Audits |
| --- | --- | --- |
| Relay | Swaps and bridges | [Contract audits](https://docs.relay.link/security/contract-audits) (Zellic, Certora) |
| CoW Protocol | Limit orders on EVM chains | [Audit reports](https://github.com/cowprotocol/contracts/tree/main/audits) |
| Privy | Wallet connections, and wallets made from email, Google or X | [Security](https://docs.privy.io/security): SOC 2 Type II, audits by Cure53, Zellic and Doyensec |

These are the protocols' own audits, not an audit of PicoSwap.

## Reporting a bug or security issue

To report a bug, use **Report a bug** in the footer, which opens the project's [GitHub issues](https://github.com/gd-moarph/PicoSwap/issues). Include the page you were on and your browser, and for a stuck swap the transaction hash.

To report a security problem, don't open a public issue. Follow `SECURITY.md` in the [repository](https://github.com/gd-moarph/PicoSwap), or use GitHub's private vulnerability reporting on the repository.

Never include your seed phrase or private keys in any report.
