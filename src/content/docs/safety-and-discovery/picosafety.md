---
title: "PicoSafety"
description: "How the PicoSafety score works, what it checks, how to read coverage and confidence, and its limits."
section: "Safety & discovery"
order: 1
---

PicoSafety gives a token a risk score from 0 to 100, based on security checks, holder concentration, liquidity and market activity. It is a quick screening tool to spot common red flags before you buy, not an audit or a guarantee.

Open [PicoSafety](/picosafety), choose a chain and paste a token address. The same score also appears as the **PicoSafety Rating** in the chart beside the swap ticket. Select the rating to open the full report. **Check another token** brings the form back.

You can select **Check** up to 50 times a day. Opening a token's rating from a list or a link doesn't count. The day resets at 00:00 UTC.

## Reading the score

| Score | Band | What it means |
| --- | --- | --- |
| 75 to 100 | Low risk | No major risk flags in the data that was returned |
| 50 to 74 | Caution | Some risk indicators; review them before trading |
| 0 to 49 | High risk | Serious risk indicators found |
| No number | Not rated | Not enough verified data for a meaningful score |

Under the score you see the list of **risk indicators** and a **score breakdown** with points for each check.

## What PicoSafety checks

Each check earns points when the data shows it is safe. A check the provider doesn't return earns **no points** and is shown as unknown: missing data is never treated as safe.

| Check | Max points | Looks for |
| --- | --- | --- |
| Holder concentration | 20 | Share held by the top 10 wallets, excluding pools, lockers, exchanges and burn addresses |
| Mint authority | 10 | Whether new tokens can still be minted |
| Honeypot check | 10 | Whether holders may be unable to sell |
| Pool liquidity | 10 | Total liquidity across indexed pools (full points from $250,000) |
| Freeze / pause authority | 8 | Whether someone can freeze accounts or pause trading |
| Can sell all | 7 | Whether selling your full balance may be restricted |
| Close / upgrade control | 7 | Whether the token can be closed or its contract upgraded |
| Balance-changing authority | 5 | Whether an authority can change holder balances |
| Buy / sell tax or transfer fee | 5 | Taxes on EVM tokens, or a Token-2022 transfer fee on Solana |
| Liquidity locked | 5 | Share of liquidity that is locked or burned |
| Transfer access controls | 3 | Blacklists, whitelists, or Solana transfer restrictions and hooks |
| Can buy | 3 | Whether the token can be bought |
| 24h trading volume | 3 | Trading activity in the last 24 hours |
| Source / metadata assurance | 2 | Verified contract source on EVM, immutable metadata on Solana |
| Pair history and activity | 2 | Pair age and number of trades in 24 hours |

### Critical risk cap

If GoPlus reports honeypot behavior, sell restrictions, a possible counterfeit token or a rug-pull indicator, the score is capped at 20, whatever the other checks say. The report shows **Critical risk cap applied**.

## Where the data comes from

- **GoPlus Token Security:** contract and token controls such as minting, freezing, honeypot simulation, taxes and holder lists.
- **DEX Screener:** liquidity, 24h volume, pair age, buys and sells, price and market cap. If DEX Screener doesn't answer, PicoSwap reads the token's pools from GeckoTerminal instead.
- **On-chain data:** on Solana, PicoSwap reads the top holders and pool liquidity directly from the chain. On EVM chains, PicoSwap fills checks that GoPlus left out with its own on-chain reads. GoPlus answers always take priority.
- **Jupiter Organic Score (Solana):** shown as extra evidence. A low score (under 30) adds a warning about mostly non-organic trading. It doesn't change the PicoSafety score.

On EVM chains GoPlus doesn't cover, PicoSwap runs its own on-chain checks and shows a score only when at least 60% of the evidence is verified. If nothing covers a chain, the report says **Not covered**.

Results are cached for about 5 minutes.

## Coverage and confidence

Every report shows **evidence coverage**: the share of the 100 points that could be checked with real data.

| Coverage | Confidence |
| --- | --- |
| 80% or more | High |
| 60% to 79% | Partial |
| 35% to 59% | Low |
| Under 35% | Not rated |

A high score needs broad coverage. If many checks are unknown, the score stays low even when nothing bad was found.

## Limitations

- PicoSafety screens for known risk patterns from available data. It can't detect every scam, insider plan or future change.
- Provider data can be delayed, incomplete or wrong.
- New tokens often have little history, so their scores move quickly.
- A Low risk band is not a recommendation to buy.

PicoSafety is not financial advice. Always check the token yourself before you trade.

## Sharing a check

Under **Share this check** you can turn any report into an image card with the score, band, main risks and key market numbers. Copy it, use your device's share sheet, or post it to X, Telegram, Facebook or Discord. When a wallet is connected, the card's link and QR code are your [invite link](/docs/alerts-and-community/profiles-and-wrapped#invite-friends).

