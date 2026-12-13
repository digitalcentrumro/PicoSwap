---
title: "Regions and restrictions"
description: "The optional region blocking and wallet sanctions screening an instance can turn on, and the location rules of the protocols behind Solana orders."
section: "Trust & security"
order: 3
---

The PicoSwap code doesn't restrict any feature by country on its own. Whoever runs a PicoSwap instance can turn on two optional checks: blocking of comprehensively sanctioned regions, and sanctions screening of wallets. Some protocols behind PicoSwap also set their own location rules. This page lists them.

## Blocking of sanctioned regions

Region blocking is optional. When the instance you use has it turned on, the whole app is blocked for visitors from these places:

| Country or region |
| --- |
| Cuba |
| Iran |
| North Korea |
| Syria |
| Crimea and Sevastopol (Ukraine) |
| Donetsk (Ukraine) |
| Luhansk (Ukraine) |

Visitors there see a short notice that the app isn't offered in sanctioned countries and regions, instead of the app.

The visitor's approximate location (country and region) is used only for this check. PicoSwap doesn't track precise location.

## Sanctions screening of wallets

Wallet screening is optional. When the instance you use has it turned on, each wallet address is screened against sanctions lists when it signs its one message (see [Connect your wallets](/docs/getting-started/connect-and-sign-in#the-one-signature)). A listed address is refused.

Only the wallet address is screened, against public sanctions lists such as the US Treasury's (OFAC) list of sanctioned crypto addresses.

## Solana limit orders and DCA

Solana limit orders and DCA run on Jupiter, so Jupiter's own restrictions apply. These include the United States, China, Singapore and the other locations listed in Jupiter's terms. If you are in one of them, don't use these features. See [Limit orders and DCA](/docs/trading/limit-orders-and-dca).

## No VPNs or workarounds

Don't use a VPN, proxy or other tool to hide your location to get around these restrictions.

## Third-party terms

Relay, CoW Protocol, Jupiter, Privy and your wallet each have their own terms, and some set their own location rules. Using a feature means those terms apply as well.

## Questions

Whether region blocking and wallet screening are on is decided by whoever runs the instance you use, so ask them first if you think you have been blocked by mistake. Restrictions that the law or a protocol requires can't be lifted. For questions about the code itself, open an issue on [GitHub](https://github.com/gd-moarph/PicoSwap/issues).
