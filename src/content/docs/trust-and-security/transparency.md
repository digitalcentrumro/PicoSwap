---
title: "Transparency"
description: "Check PicoSwap's fees, where they go and how the app works for yourself: the full source code is public."
section: "Trust & security"
order: 2
---

PicoSwap is open source, so you can check its fees and how it works for yourself.

## Fees, shown first

Every PicoSwap fee is shown before you sign: on the swap ticket (**Swap fee**) and on the order ticket. The full list is on [Fees](/docs/trading/fees).

## Where the fees go

Each PicoSwap fee goes to the fee wallets set up by whoever runs the instance you are using. Nothing is paid back to traders or inviters: invites only record who invited whom.

The fees in the docs are the defaults in the code. Whoever runs an instance can change them, and the ticket always shows the fee that applies.

## Open source

PicoSwap is released under the MIT License. The full source code is at [github.com/gd-moarph/PicoSwap](https://github.com/gd-moarph/PicoSwap). Anyone can read how fees are worked out, what data is sent to which provider and what each signature does, and anyone can run their own copy.

If something isn't working for you, see [Troubleshooting](/docs/help/troubleshooting), or check the open [GitHub issues](https://github.com/gd-moarph/PicoSwap/issues).

## In short

- **No token.** PicoSwap has no token.
- **No custody.** PicoSwap never holds your funds or keys. See [Security](/docs/trust-and-security/security).
- **Rules in writing.** Fees, invites and restrictions are described on these pages, and in the code.
