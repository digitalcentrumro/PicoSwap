<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/picoswap-logo-for-dark-background.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/brand/picoswap-logo-for-light-background.png">
  <img src="docs/brand/picoswap-logo-for-light-background.png" alt="PicoSwap" width="360">
</picture>

<h3>Swap any token. On 50+ networks.</h3>

<p>An open-source, self-hostable, non-custodial web app for multichain swaps and token-safety checks.</p>

<p>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/LICENSE-MIT-2563eb?style=for-the-badge&labelColor=27272a&logo=opensourceinitiative&logoColor=white"></a>
  <img alt="Self-hosted" src="https://img.shields.io/badge/HOSTING-SELF--HOSTED-0b7a4d?style=for-the-badge&labelColor=27272a">
  <img alt="Custody" src="https://img.shields.io/badge/CUSTODY-NONE,_YOUR_WALLET_SIGNS-a4f2ca?style=for-the-badge&labelColor=27272a">
  <img alt="Networks" src="https://img.shields.io/badge/NETWORKS-50+-7c3aed?style=for-the-badge&labelColor=27272a&logo=ethereum&logoColor=white">
</p>

<p>
  <img alt="Astro" src="https://img.shields.io/badge/ASTRO-7-ff5d01?style=for-the-badge&labelColor=27272a&logo=astro&logoColor=white">
  <img alt="React" src="https://img.shields.io/badge/REACT-19-149eca?style=for-the-badge&labelColor=27272a&logo=react&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TYPESCRIPT-STRICT-3178c6?style=for-the-badge&labelColor=27272a&logo=typescript&logoColor=white">
  <img alt="Node.js" src="https://img.shields.io/badge/NODE.JS-22+-5fa04e?style=for-the-badge&labelColor=27272a&logo=nodedotjs&logoColor=white">
  <img alt="PostgreSQL" src="https://img.shields.io/badge/POSTGRESQL-DATA-4169e1?style=for-the-badge&labelColor=27272a&logo=postgresql&logoColor=white">
</p>

<p>
  <img alt="Relay" src="https://img.shields.io/badge/RELAY-SWAPS_&_BRIDGING-0b7a4d?style=for-the-badge&labelColor=27272a">
  <img alt="CoW Protocol" src="https://img.shields.io/badge/COW_PROTOCOL-LIMIT_ORDERS-0f766e?style=for-the-badge&labelColor=27272a">
  <img alt="Solana" src="https://img.shields.io/badge/SOLANA-JUPITER-9945ff?style=for-the-badge&labelColor=27272a&logo=solana&logoColor=white">
  <img alt="Privy" src="https://img.shields.io/badge/PRIVY-WALLETS-ea580c?style=for-the-badge&labelColor=27272a">
</p>

<p>
  <a href="#getting-started"><b>Get started</b></a> ·
  <a href="src/content/docs"><b>User docs</b></a> ·
  <a href="https://github.com/gd-moarph/PicoSwap/issues"><b>Report a bug</b></a> ·
  <a href="SECURITY.md"><b>Security</b></a> ·
  <a href="CONTRIBUTING.md"><b>Contributing</b></a>
</p>

</div>

---

## Table of contents

- [About](#about)
- [Features](#features)
- [Integrations](#integrations)
- [Architecture](#architecture)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Scripts](#scripts)
- [Project structure](#project-structure)
- [Security model](#security-model)
- [Running your own instance](#running-your-own-instance)
- [Contributing](#contributing)
- [License](#license)

## About

PicoSwap brings swapping, bridging, limit orders and token research together in one fast interface, without ever taking custody of user funds. It is an open-source project: there is no official hosted instance, so you run your own.

- **Non-custodial.** Every trade is signed in the user's own wallet. The app never holds funds or private keys.
- **Multichain.** Single-chain swaps and cross-chain bridging across 50+ networks, including EVM chains, Solana and Bitcoin.
- **Safety first.** Every token can be checked with PicoSafety, a 0 to 100 risk score built from public security and market data.
- **Yours to run.** MIT-licensed, configured entirely through environment variables, with every optional provider switching itself off when its key is missing.

This repository contains the complete app: the Astro server, the React front end, the API routes and the background jobs.

## Features

| Feature | What it does | Powered by |
| :-- | :-- | :-- |
| 🔁 **Swaps & bridging** | Swap on one chain or move tokens between chains in a single step | Relay |
| ⏱️ **Limit orders & DCA** | Set a target price, or spread a buy over time | CoW Protocol (EVM), Jupiter (Solana) |
| ✍️ **Swap by sentence** | Type a swap in plain words and the ticket fills itself | OpenRouter (optional) |
| 🛡️ **PicoSafety** | A 0 to 100 token risk score with the evidence behind it | GoPlus, on-chain data, block explorers |
| 💼 **Portfolio** | Balances and PnL across EVM chains and Solana | Alchemy, Zerion, Mobula |
| 👀 **Watchlist & Tracker** | Follow tokens and wallets, with real-time alerts | Helius, Alchemy Notify |
| 🔔 **Alerts** | Wallet alerts by web push, installable app (PWA) | Web Push |
| 💳 **Buy crypto** | Card, Apple Pay, Google Pay or bank transfer, straight into the wallet | Meld, Privy |
| 🧾 **My Activity** | Swaps, limit orders and DCA from every connected wallet, with CSV export | Relay, CoW, Jupiter |
| 🎁 **Invites & Wrapped** | Invite links that record who brought whom, and a yearly recap of your swaps | PostgreSQL |
| 📚 **Docs** | User documentation built into the app at `/docs` | Astro content collections |

## Integrations

Every integration is optional except where marked. A feature whose provider is not configured switches itself off.

| Provider | Used for | Required |
| :-- | :-- | :-: |
| [Relay](https://relay.link) | Swap quotes, execution and app fees | ✅ for swaps |
| [Privy](https://privy.io) | Wallet sign-in and an embedded EVM wallet | ✅ for sign-in |
| [Alchemy](https://alchemy.com) | EVM and Solana RPC, wallet history, address webhooks | ✅ recommended |
| [PostgreSQL](https://www.postgresql.org) | Sessions, swap ledger, watchlists, alerts, invites | ✅ recommended |
| [Redis](https://redis.io) | Shared cache and rate limits across replicas | Optional |
| [Jupiter](https://jup.ag) | Solana limit orders, DCA and best-price routes | Optional |
| [CoW Protocol](https://cow.fi) | EVM limit orders | Optional |
| [GoPlus](https://gopluslabs.io) | Token security checks | Optional |
| [CoinGecko](https://www.coingecko.com) · [DEX Screener](https://dexscreener.com) | Market data and movers | Optional |
| [Hyperliquid public API](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api) | Live coin prices for wallet balances (no key) | Automatic |
| [Zerion](https://zerion.io) · [Mobula](https://mobula.io) | Portfolio data | Optional |
| [Helius](https://helius.dev) | Real-time Solana wallet alerts | Optional |
| [OpenRouter](https://openrouter.ai) | Swap by sentence and token summaries | Optional |
| [Resend](https://resend.com) | Operator email notices | Optional |
| [PostHog](https://posthog.com) | Analytics and error tracking | Optional |
| [Cloudflare Turnstile](https://www.cloudflare.com/products/turnstile/) | Bot protection on invite codes | Optional |

## Architecture

```mermaid
flowchart TB
    subgraph Client["Browser"]
        U["Astro pages + React islands"]
        W[("User wallet<br/>signs every transaction")]
    end

    subgraph Server["Astro Node server"]
        S["Pages, API routes, middleware"]
        J["Background jobs<br/>ledger sync, alerts, movers"]
    end

    subgraph Storage["Storage"]
        P[("PostgreSQL")]
        R[("Redis")]
    end

    subgraph Providers["External providers"]
        X["Relay<br/>swaps and bridging"]
        A["Alchemy and public RPC"]
        O["CoW Protocol and Jupiter<br/>limit orders and DCA"]
        D["Market and safety data<br/>GoPlus, DEX Screener, CoinGecko, Zerion"]
    end

    U --> W
    U -->|HTTPS| S
    S --> P
    S --> R
    J --> P
    S --> X
    S --> A
    S --> O
    S --> D
    J --> X
```

- **One app, one server.** Astro runs in server mode on the Node adapter. Pages render on the server, and interactive parts are React islands.
- **Keys stay on the server.** Routes under `src/pages/api` proxy Relay, RPC and data providers, so API keys never reach the browser.
- **Background jobs** start from [`src/middleware.ts`](src/middleware.ts) and can be switched off per instance with `BACKGROUND_JOBS_ENABLED=false`.
- **Chains** are defined once in [`src/lib/chain-registry.ts`](src/lib/chain-registry.ts) and synced with Relay's live chain list before every build.

## Getting started

### Prerequisites

| Tool | Version |
| :-- | :-- |
| Node.js | 22.23 or newer |
| npm | Bundled with Node.js |
| PostgreSQL | Optional for a first look |

### Install and run

```bash
git clone https://github.com/gd-moarph/PicoSwap.git
cd PicoSwap
npm install
cp .env.example .env.local   # fill in at least the "Core" block
npm run dev
```

Open <http://localhost:4321>. The UI loads without provider keys, and each feature turns on once its provider is configured.

## Configuration

All configuration uses environment variables, documented section by section in [`.env.example`](.env.example).

| Variable | Purpose | Where to get it |
| :-- | :-- | :-- |
| `PUBLIC_SWAP_ORIGIN` | Public URL of your deployment (also set at build time) | Your domain |
| `PUBLIC_PRIVY_APP_ID` | Wallet sign-in (public) | [Privy dashboard](https://dashboard.privy.io) |
| `RELAY_API_KEY` | Swap quotes and execution (server only) | [Relay](https://relay.link) |
| `ALCHEMY_API_KEY` | EVM and Solana RPC (server only) | [Alchemy dashboard](https://dashboard.alchemy.com) |
| `DATABASE_URL` | PostgreSQL connection; tables are created on first use | Any PostgreSQL host |
| `PUBLIC_RELAY_OPERATIONS_FEE_RECIPIENT` | Wallet that receives your instance's swap fees | Your own EVM address |

> [!IMPORTANT]
> Variables with a `PUBLIC_` prefix are bundled into the browser. Never put an API key, private key or seed phrase in a `PUBLIC_` variable, and never commit `.env.local`.

## Scripts

| Command | Description |
| :-- | :-- |
| `npm run dev` | Start the development server |
| `npm run build` | Create a production build in `dist/` |
| `npm start` | Run the production server (`dist/server/entry.mjs`) |
| `npm test` | Run the unit tests (Vitest) |
| `npm run test:e2e` | Run the end-to-end tests (Playwright; run `npx playwright install` once) |

## Project structure

```text
PicoSwap/
├── src/
│   ├── pages/          Astro pages and API routes (src/pages/api)
│   ├── components/     React components
│   ├── server/         Server-only code: database, jobs, provider clients, rate limits
│   ├── lib/            Code shared by server and browser: chains, fees, formatting
│   ├── content/docs/   User documentation, rendered at /docs
│   ├── styles/         CSS (see DESIGN.md)
│   └── middleware.ts   Security headers, sanctions check, background jobs
├── tests/              Vitest unit tests
├── e2e/                Playwright end-to-end tests
├── scripts/            Build helpers: chain sync, icons, OG images, VAPID keys
├── public/             Static assets: icons, fonts, sounds
└── docs/               Brand assets and the chain onboarding guide
```

Good places to start reading: [`chain-registry.ts`](src/lib/chain-registry.ts) for supported chains ([how to add one](docs/chain-onboarding.md)), [`fee-rules.ts`](src/lib/fee-rules.ts) for fees, and [`quote-policy.ts`](src/server/quote-policy.ts) for the swap quote policy.

## Security model

| Area | How it is handled |
| :-- | :-- |
| **Funds** | Users sign every transaction in their own wallet. The app never holds user funds or keys. |
| **API keys** | Server-only. Provider calls go through same-origin API routes. |
| **RPC proxy** | Allowed methods and body sizes are checked, with per-visitor and shared rate limits. |
| **Headers** | Content Security Policy (report-only by default, enforced with `CSP_ENFORCE=true`) and strict security headers. |
| **Forwarded headers** | Only the host in `PUBLIC_SWAP_ORIGIN` is trusted for `X-Forwarded-*`. |
| **Abuse** | Optional Cloudflare Turnstile, edge-only access, sanctions screening and a sanctioned-region block. |

Found a vulnerability? Please report it privately as described in [SECURITY.md](SECURITY.md).

## Running your own instance

1. Set `PUBLIC_SWAP_ORIGIN` to your domain, both at build time and at runtime. It sets canonical links, sign-in messages and the only host whose forwarded headers are trusted.
2. Point the fee variables (`PUBLIC_RELAY_OPERATIONS_FEE_RECIPIENT` and the others in `.env.example`) at your own wallets, and change the rates in [`src/lib/fee-rules.ts`](src/lib/fee-rules.ts) if you like.
3. Build and start the server (`npm run build`, `npm start`) behind a TLS-terminating proxy, with PostgreSQL and optionally Redis.
4. Replace the PicoSwap name and logo if you publish your instance (see [Trademarks](#trademarks)).

## Contributing

Contributions are welcome: bug fixes, new chains, documentation and features. Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request, and open an issue first for larger changes.

## Disclaimer

> [!WARNING]
> PicoSwap is software that interacts with public blockchains and third-party protocols. It is provided "as is", without warranty of any kind. Trading digital assets carries substantial risk of loss. Whoever deploys an instance is responsible for operating it lawfully. Nothing in this repository is financial advice.

## License

Released under the [MIT License](LICENSE) © PicoSwap contributors.

### Trademarks

The MIT License covers the code. The PicoSwap name and logo are not licensed for use by forks, so please rebrand if you publish your own instance. Third-party logos under `public/` belong to their respective owners. The bundled Geist and Instrument Sans fonts are licensed under the [SIL Open Font License 1.1](https://openfontlicense.org).

Developed by **Digital Centrum S.R.L** · [www.digitalcentrum.ro](https://www.digitalcentrum.ro)

<div align="center">
<br>
<sub>Built in the open · <a href="https://github.com/digitalcentrumro/PicoSwap">github.com/digitalcentrumro/PicoSwap</a></sub>
</div>
