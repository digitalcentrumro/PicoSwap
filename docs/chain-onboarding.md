# Enabling a chain across PicoSwap

`src/lib/chain-registry.ts` is the source of truth for chains supported by PicoSwap. Swap network configuration, Alchemy RPC routing, wallet activity scans, Launches chain filtering, chain labels, and explorer links all derive from that registry.

Before adding a chain, verify all of the following on mainnet:

1. Relay lists the chain as enabled in `GET https://api.relay.link/chains`.
2. Alchemy provides the chain RPC and `alchemy_getAssetTransfers`. Verify the transfer categories individually; do not request `internal` unless the network accepts it.
3. DEX Screener returns pairs for the chain and the API's `chainId` slug matches the slug that will be added to the registry.
4. The chain definition from `viem/chains` has the right chain ID, native currency, and explorer.

Then add one `EVM_CHAIN_CONFIGS` entry with the viem chain, Alchemy network slug, fallback RPC, DEX Screener slug aliases, and supported history categories. The shared consumers should pick it up automatically. Keep the active-chain filter in `Web3Providers` tied to `APP_CHAIN_IDS`; do not create separate chain lists in feature components.

For non-EVM networks, extend the registry with an equivalent typed configuration and add its wallet-history/RPC adapter before enabling it in Relay swaps.
