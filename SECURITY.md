# Security policy

PicoSwap handles wallet connections and transaction signing, so we take security reports seriously.

## Reporting a vulnerability

Please **do not** open a public GitHub issue for security problems.

Use GitHub's [private vulnerability reporting](https://github.com/gd-moarph/PicoSwap/security/advisories/new).

Include a description of the issue, the steps to reproduce it, the impact you expect, and any proof of concept. We will acknowledge your report, keep you updated while we investigate, and credit you in the fix if you wish.

## Scope

In scope: the code in this repository. There is no official hosted instance; issues in someone else's deployment (its configuration or infrastructure) should go to whoever runs it.

Out of scope: third-party providers the app integrates with (Relay, Privy, Jupiter, CoW Protocol and others; report those to the provider), social engineering, and denial-of-service testing against anyone's deployment.

## Supported versions

Only the latest commit on `main` is supported.
