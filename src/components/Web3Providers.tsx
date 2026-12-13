import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Theme } from './AppHeader';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import {
  PrivyProvider,
  usePrivy,
  useExportWallet as useEvmExportWallet,
  useFundWallet as useEvmFundWallet,
  useWallets as useEvmWallets,
  useConnectWallet,
  useModalStatus,
  type ConnectedWallet,
  type PrivyClientConfig,
  type User,
} from '@privy-io/react-auth';
import {
  toSolanaWalletConnectors,
  useExportWallet as useSolanaExportWallet,
  useFundWallet as useSolanaFundWallet,
  useSignMessage as useSolanaSignMessage,
  useSignTransaction as useSolanaSignTransaction,
  useWallets as useSolanaWallets,
  type ConnectedStandardSolanaWallet,
} from '@privy-io/react-auth/solana';
import { createConfig as createPrivyWagmiConfig, WagmiProvider as PrivyWagmiProvider } from '@privy-io/wagmi';
import { RelayKitProvider, type RelayKitTheme } from '@relayprotocol/relay-kit-ui';
import '@relayprotocol/relay-kit-ui/styles.css';
import type { AdaptedWallet, RelayChain } from '@relayprotocol/relay-sdk';
import { configureViemChain } from '@relayprotocol/relay-sdk/chain-utils';
import { adaptSolanaWallet } from '@relayprotocol/relay-svm-wallet-adapter';
import { createConfig, http, WagmiProvider, useAccount } from 'wagmi';
import { Connection, PublicKey, VersionedTransaction } from '@solana/web3.js';
import { Buffer } from 'buffer';
import { toHex } from 'viem';
import { devDemoWallet } from '../lib/dev-demo';
import { withLocalChainIcons } from '../lib/local-chain-icon';
import { SWAP_FEES } from '../lib/fee-rules';
import { APP_CHAIN_IDS, APP_EVM_CHAINS, DESTINATION_ONLY_CHAIN_IDS, formatChainDisplayName, getAppChainLabel, RELAY_BITCOIN_CHAIN_ID, RELAY_SOLANA_CHAIN_ID } from '../lib/chain-registry';

// Relay's SVM adapter calls Buffer.from() when it builds Solana transactions.
// Browsers do not provide Node's Buffer global, so expose the browser polyfill.
if (typeof globalThis.Buffer === 'undefined') globalThis.Buffer = Buffer;

const appName = 'PicoSwap';
/** Privy (connects wallets; makes one for email / Google / X). Public by design: it only names the Privy app; the dashboard controls what it allows. */
const privyAppId = import.meta.env.PUBLIC_PRIVY_APP_ID?.trim() || '';
const platformFeeRecipient = import.meta.env.PUBLIC_RELAY_OPERATIONS_FEE_RECIPIENT?.trim() || '';
const isEvmAddress = (value: string) => /^0x[a-fA-F0-9]{40}$/.test(value);
// Swap fees of 4 Dec 2026: every fee goes to Operations; the reward wallets are no longer needed.
const feeSplitConfigured = isEvmAddress(platformFeeRecipient);

const evmNetworks = APP_EVM_CHAINS;
export { RELAY_SOLANA_CHAIN_ID };
export const relayChainLabel = (chain: RelayChain) => {
  const canonicalLabel = getAppChainLabel(chain.id);
  return canonicalLabel !== 'EVM' ? canonicalLabel : formatChainDisplayName(chain.displayName || chain.name);
};
// Destination-only networks (Hyperliquid core, Tron, TON, XRP…) take a pasted address; they are not wallet networks.
const relayChainIds = [...APP_CHAIN_IDS, ...DESTINATION_ONLY_CHAIN_IDS];
const relayChainIdSet = new Set(relayChainIds);
const relayChainOrder = new Map(relayChainIds.map((id, index) => [id, index]));
const emptyRelayChains: RelayChain[] = [];
const appOrigin = () => typeof window === 'undefined' ? 'http://localhost:4321' : window.location.origin;
const localRpc = (path: string) => new URL(path, appOrigin()).toString();
const evmRpc = (id: number) => localRpc(`/api/alchemy/${id}`);

// Shared blockchain reads go through our own capped RPC relay, so a "slow down" (429) or any other 4xx is never retried:
// retrying multiplies the load exactly when capacity is short. Other failures retry twice (the default is three).
function shouldRetry(failureCount: number, error: unknown) {
  const err = error as { status?: number; cause?: { status?: number }; message?: string } | null;
  const status = err?.status ?? err?.cause?.status;
  if (status && status >= 400 && status < 500) return false;
  if (/429|rate.?limit|capacity reached|too many requests/i.test(String(err?.message ?? ''))) return false;
  return failureCount < 2;
}
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: shouldRetry } } });

const evmTransports = Object.fromEntries(evmNetworks.map(({ id }) => [id, http(evmRpc(id))])) as Record<(typeof evmNetworks)[number]['id'], ReturnType<typeof http>>;
/** With Privy, wagmi's connectors come from Privy: the user's Privy wallet plus any wallet they connect (MetaMask…). */
const privyWagmiConfig = createPrivyWagmiConfig({ chains: evmNetworks, transports: evmTransports, ssr: true });
const fallbackWagmiConfig = createConfig({ chains: evmNetworks, transports: evmTransports, ssr: true });

/**
 * Coming back from Google or X (the page loads with privy_oauth_* in the address), Privy opens its window ("All set!")
 * while the page is still loading. Its window lives at the very end of the page and briefly sits there unstyled, so
 * focusing it scrolled the page down to the footer (owner, 26 Nov). For the first few seconds of such a load, any scroll
 * the user didn't make is put back to the top. Wheel, touch, keys or a click end the guard straight away.
 */
if (typeof window !== 'undefined' && /[?&]privy_oauth_code=/.test(window.location.search)) {
  const until = Date.now() + 8000;
  let userMoved = false;
  const markUser = () => { userMoved = true; };
  const inputs = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
  const keepTop = () => {
    if (userMoved || Date.now() > until) return stop();
    // 'instant': the page has scroll-behavior: smooth, which would turn this into a slow glide that the next scroll stops.
    if (window.scrollY) window.scrollTo({ top: 0, behavior: 'instant' });
    if (document.body.scrollTop) document.body.scrollTo({ top: 0, behavior: 'instant' });
  };
  function stop() {
    window.removeEventListener('scroll', keepTop, true);
    for (const type of inputs) window.removeEventListener(type, markUser, true);
  }
  // Capture phase on window also catches scrolls of <body>, which is the page's scroller on desktop.
  window.addEventListener('scroll', keepTop, { capture: true, passive: true });
  for (const type of inputs) window.addEventListener(type, markUser, { capture: true, passive: true });
  window.setTimeout(stop, 8000);
}

/** Solana reads and sends go through our own RPC relay, like before. */
const solanaConnection = typeof window === 'undefined' ? undefined : new Connection(localRpc('/api/solana-rpc'), { commitment: 'confirmed' });
const solanaConnectors = typeof window === 'undefined' ? undefined : toSolanaWalletConnectors();

/**
 * Wallet model v3 (owner, 4 Dec 2026: no PicoSwap accounts). Privy only connects wallets, or makes one for people who come
 * with email, Google or X. "Connect" opens Privy's window: wallets first (installed ones on top, merged, with a search
 * box), then email, Google, X and passkey. A wallet connected there is just connected (no Privy login); email, Google,
 * X and passkey log in to Privy, which makes an EVM wallet that signs with no window (showWalletUIs: false).
 * SMS is left out: it only works in the US and Canada.
 */
const CONNECT_METHODS: NonNullable<PrivyClientConfig['loginMethods']> = ['wallet', 'email', 'google', 'twitter', 'passkey'];
/** The wallet picker's order: installed wallets first (Solana and EVM), then popular ones, then WalletConnect. */
const WALLET_ORDER: NonNullable<NonNullable<PrivyClientConfig['appearance']>['walletList']> = ['detected_solana_wallets', 'detected_ethereum_wallets',
  'phantom', 'metamask', 'solflare', 'coinbase_wallet', 'okx_wallet', 'backpack', 'rainbow', 'wallet_connect'];

function privyConfig(theme: Theme): PrivyClientConfig {
  const origin = appOrigin();
  return {
    appearance: {
      theme: theme === 'light' ? 'light' : '#0c1010',
      accentColor: theme === 'light' ? '#0b7a4d' : '#a4f2ca',
      logo: `${origin}/favicon.svg`,
      landingHeader: 'Connect to PicoSwap',
      // Privy cuts this text at about 100 characters. 18+ and the Terms: Privy's own footer links them (legal below).
      loginMessage: 'Your wallet, or email, Google or X.',
      showWalletLoginFirst: true,
      walletChainType: 'ethereum-and-solana',
      walletList: WALLET_ORDER,
    },
    loginMethods: CONNECT_METHODS,
    supportedChains: [...evmNetworks],
    embeddedWallets: {
      // Email, Google, X and passkey get an EVM wallet; no Solana one.
      ethereum: { createOnLogin: 'all-users' },
      solana: { createOnLogin: 'off' },
      showWalletUIs: false,
    },
    externalWallets: solanaConnectors ? { solana: { connectors: solanaConnectors } } : undefined,
  };
}

const relayBaseApiUrl = () => new URL('/api/relay', appOrigin()).toString();
const RelayNetworkContext = createContext({ chains: emptyRelayChains, loading: true });

export function useRelayNetworks() {
  return useContext(RelayNetworkContext);
}

async function loadRelayNetworks({ signal }: { signal: AbortSignal }) {
  const response = await fetch(`${relayBaseApiUrl()}/chains`, { signal });
  if (!response.ok) throw new Error('Couldn’t load networks. Refresh the page.');
  const { chains } = await response.json() as { chains: Array<RelayChain & { disabled?: boolean }> };
  return chains
    .filter((chain) => relayChainIdSet.has(chain.id) && !chain.disabled)
    .map((chain) => {
      if (chain.id === RELAY_BITCOIN_CHAIN_ID || DESTINATION_ONLY_CHAIN_IDS.has(chain.id)) {
        // Bitcoin is not an EVM chain, so it bypasses configureViemChain.
        // Relay Kit's chain picker reads `icon.dark` / `icon.light`, not the
        // raw API `iconUrl` field; map the same Relay asset paths here.
        const iconBase = `https://assets.relay.link/icons/${chain.id}`;
        return {
          ...chain,
          icon: {
            dark: `${iconBase}/dark.png`,
            light: chain.iconUrl ?? `${iconBase}/light.png`,
          },
        };
      }
      const httpRpcUrl = localRpc(chain.id === RELAY_SOLANA_CHAIN_ID ? '/api/solana-rpc' : `/api/alchemy/${chain.id}`);
      const configured = configureViemChain({ ...chain, httpRpcUrl } as Parameters<typeof configureViemChain>[0]);
      return {
        ...configured,
        viemChain: {
          ...configured.viemChain,
          rpcUrls: { default: { http: [httpRpcUrl] } },
        },
      };
    })
    // Our small copies of Relay's chain logos (Relay's are up to 2000 px and never cached).
    .map((chain) => withLocalChainIcons(chain))
    .sort((a, b) => (relayChainOrder.get(a.id) ?? Infinity) - (relayChainOrder.get(b.id) ?? Infinity));
}
// The app fee the swap form starts from; the server sets the real one on every quote (quote-policy serverAppFees).
const appFees = !feeSplitConfigured ? [] : [{ recipient: platformFeeRecipient as `0x${string}`, fee: String(SWAP_FEES.otherBps) }];

type WalletNamespace = 'solana' | 'eip155' | 'bip122';
type WalletSession = {
  /** A wallet provider (Privy) is configured, so people can connect. */
  walletEnabled: boolean;
  activeAddress: string | null;
  evmAddress: string | null;
  solanaAddress: string | null;
  /** Bitcoin wallets are not available yet (Privy only signs raw Bitcoin hashes; a PicoSwap signer comes later). */
  bitcoinAddress: string | null;
  solanaPublicKey: PublicKey | null;
  solanaConnection: Connection | undefined;
  solanaRelayWallet: AdaptedWallet | undefined;
  bitcoinRelayWallet: AdaptedWallet | undefined;
  signSolanaTransaction: ((transaction: VersionedTransaction) => Promise<VersionedTransaction>) | undefined;
  /** Chain the EVM wallet is on; smart-contract wallet signatures are verified there. */
  evmChainId: number | undefined;
  /** Which of the active wallets Privy made (email / Google / X), as opposed to a wallet the user brought. */
  embedded: { solana: boolean; eip155: boolean };
  /** Privy’s own window is open (connecting, finishing a Google / X / email login, making the wallet). */
  authWindowOpen: boolean;
  /** Disconnecting is still finishing (Privy ends its login after it already reports it ended). */
  signingOut: boolean;
  /** A returning visitor's wallets are still coming back (Privy loading, or logged in with no wallet back yet). */
  restoring: boolean;
  /** The EVM wallet Privy made for an email / Google / X login (signs with no window), or null. */
  picoswapEvmAddress: string | null;
  /** A Solana wallet Privy made earlier (none are made any more), or null. */
  picoswapSolanaAddress: string | null;
  /** Nothing connected (no namespace): Privy's window, wallets then email / Google / X. Otherwise: one more wallet. */
  openConnect: (namespace?: WalletNamespace) => void;
  /** Shows the private key of a wallet Privy made, in Privy's secure window, so the user can keep a copy. */
  exportWallet: (namespace: 'solana' | 'eip155') => void;
  /** Opens PicoSwap's Buy crypto sheet for the connected wallet. Returns false when no wallet is connected. */
  openBuyCrypto: () => boolean;
  /** A direct checkout link for the connected wallet, or null (Privy's funding window is used instead). */
  buyCryptoUrl: () => string | null;
  /** Privy's card / exchange funding window for the active wallet. */
  openBuyCryptoProviders: () => void;
  /** Disconnects every wallet (and ends the Privy login of an email / Google / X wallet). */
  disconnect: () => Promise<void>;
  /** Disconnects one wallet; the one Privy made goes by ending its login (it comes back with the same email, Google or X). */
  disconnectWallet: (address: string) => Promise<'removed' | 'failed'>;
  /** The wallets the user brought (MetaMask, Phantom…). */
  ownWallets: OwnWallet[];
  /** Every connected wallet that can trade, per chain (theirs and the one Privy made), for the Sell / Buy pickers. */
  tradingWallets: TradingWallet[];
  /** Trade from this wallet on its chain (the Sell picker). */
  preferTradingWallet: (namespace: 'eip155' | 'solana', address: string) => void;
  /** Signs a message with one connected wallet by address (a Privy wallet with no window, a brought one in its own). */
  signWithWallet: ((address: string, message: string) => Promise<string>) | undefined;
  /** Signs a Solana transaction with one connected Solana wallet (its own confirmation window). */
  signWithOwnSolana: (address: string, transaction: VersionedTransaction) => Promise<VersionedTransaction>;
  /** The Privy EVM wallet's EIP-1193 provider (signs with no window), for Withdraw. */
  picoswapEvmProvider: () => Promise<unknown>;
};
/** A wallet the user brought. `provider`: its EIP-1193 provider (EVM only). */
export type OwnWallet = { namespace: 'eip155' | 'solana'; address: string; name: string; icon?: string; getProvider?: () => Promise<unknown> };
/** A wallet that can trade. `picoswap`: the wallet Privy made. */
export type TradingWallet = { namespace: 'eip155' | 'solana'; address: string; name: string; picoswap: boolean; icon?: string };

const emptyWalletSession: WalletSession = {
  walletEnabled: Boolean(privyAppId),
  activeAddress: null,
  evmAddress: null,
  solanaAddress: null,
  bitcoinAddress: null,
  solanaPublicKey: null,
  solanaConnection,
  solanaRelayWallet: undefined,
  bitcoinRelayWallet: undefined,
  signSolanaTransaction: undefined,
  evmChainId: undefined,
  embedded: { solana: false, eip155: false },
  authWindowOpen: false,
  signingOut: false,
  restoring: false,
  picoswapEvmAddress: null,
  picoswapSolanaAddress: null,
  openConnect: () => undefined,
  exportWallet: () => undefined,
  openBuyCrypto: () => false,
  buyCryptoUrl: () => null,
  openBuyCryptoProviders: () => undefined,
  disconnect: async () => undefined,
  disconnectWallet: async () => 'failed' as const,
  ownWallets: [],
  tradingWallets: [],
  preferTradingWallet: () => undefined,
  signWithWallet: undefined,
  signWithOwnSolana: async () => { throw new Error('Connect the wallet first.'); },
  picoswapEvmProvider: async () => { throw new Error('Connect first.'); },
};

const WalletSessionContext = createContext<WalletSession>(emptyWalletSession);

export function useWalletSession() {
  return useContext(WalletSessionContext);
}

const isPrivySolanaWallet = (wallet: ConnectedStandardSolanaWallet) =>
  (wallet.standardWallet as unknown as { isPrivyWallet?: boolean }).isPrivyWallet === true;
/** EVM addresses compare lower-case, Solana ones as they are. */
const walletKey = (address: string) => (/^0x/i.test(address) ? address.toLowerCase() : address);

/**
 * Which wallet pays on each chain: the one picked on Sell, else a wallet the user brought (MetaMask, Phantom…), else
 * the one Privy made for an email / Google / X login. Any number of wallets can be connected at once.
 */
type Preferred = { eip155?: string; solana?: string };
type PreferredChoice = { preferred: Preferred; prefer: (namespace: 'eip155' | 'solana', address: string) => void };
const PreferredContext = createContext<PreferredChoice>({ preferred: {}, prefer: () => undefined });
function PreferredWalletProvider({ children }: { children: ReactNode }) {
  const [preferred, setPreferred] = useState<Preferred>({});
  // Same wallet again: no new state (no re-render loop for callers that prefer from an effect).
  const prefer = useCallback((namespace: 'eip155' | 'solana', address: string) => setPreferred((current) => (current[namespace] === address ? current : { ...current, [namespace]: address })), []);
  const value = useMemo(() => ({ preferred, prefer }), [preferred, prefer]);
  return <PreferredContext.Provider value={value}>{children}</PreferredContext.Provider>;
}
function pickSolanaWallet(wallets: ConnectedStandardSolanaWallet[], preferred: Preferred) {
  const picked = preferred.solana ? wallets.find((wallet) => wallet.address === preferred.solana) : undefined;
  return picked ?? wallets.find((wallet) => !isPrivySolanaWallet(wallet)) ?? wallets.find(isPrivySolanaWallet);
}
function pickEvmWallet(wallets: ConnectedWallet[], preferred: Preferred) {
  const want = preferred.eip155?.toLowerCase();
  const picked = want ? wallets.find((wallet) => wallet.address.toLowerCase() === want) : undefined;
  return picked ?? wallets.find((wallet) => wallet.walletClientType !== 'privy') ?? wallets.find((wallet) => wallet.walletClientType === 'privy');
}
/** wagmi (Relay's EVM swaps) uses the same wallet as the rest of the app. */
function PreferredWagmi({ children }: { children: ReactNode }) {
  const { preferred } = useContext(PreferredContext);
  const want = preferred.eip155;
  const pick = useCallback(({ wallets }: { wallets: ConnectedWallet[]; user: User | null }) => pickEvmWallet(wallets, { eip155: want }), [want]);
  return <PrivyWagmiProvider config={privyWagmiConfig} setActiveWalletForWagmi={pick}>{children}</PrivyWagmiProvider>;
}

/** Asks an extension wallet (MetaMask, Rabby…) to forget this site, so it isn't connected again on the next visit.
 *  Wallets without wallet_revokePermissions refuse it, and one that never answers is left after 1.5 s. */
async function revokeSitePermission(wallet: ConnectedWallet) {
  try {
    const provider = await wallet.getEthereumProvider();
    await Promise.race([
      provider.request({ method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] }),
      new Promise((resolve) => window.setTimeout(resolve, 1500)),
    ]);
  } catch { /* not supported by this wallet: Privy's own disconnect still applies */ }
}

function toBase64(bytes: Uint8Array) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function PrivyWalletSession({ children }: { children: ReactNode }) {
  const { ready, authenticated, logout, connectOrCreateWallet } = usePrivy();
  const { isOpen: authWindowOpen } = useModalStatus();
  const { chainId: evmChainId } = useAccount();
  const { wallets: evmWallets } = useEvmWallets();
  const { wallets: solanaWallets } = useSolanaWallets();
  const { signTransaction: privySignSolana } = useSolanaSignTransaction();
  const { signMessage: privySignSolanaMessage } = useSolanaSignMessage();
  const { exportWallet: exportEvm } = useEvmExportWallet();
  const { exportWallet: exportSolana } = useSolanaExportWallet();
  const { fundWallet: fundEvm } = useEvmFundWallet();
  const { fundWallet: fundSolana } = useSolanaFundWallet();
  const { connectWallet } = useConnectWallet();
  const { preferred, prefer } = useContext(PreferredContext);

  const solanaWallet = pickSolanaWallet(solanaWallets, preferred);
  const evmWallet = pickEvmWallet(evmWallets, preferred);
  const evmAddress = evmWallet?.address ?? null;
  const solanaAddress = solanaWallet?.address ?? null;
  // The wallets Privy made (email / Google / X login). They sign with no window.
  const picoswapEvmWallet = evmWallets.find((wallet) => wallet.walletClientType === 'privy');
  const picoswapSolanaWallet = solanaWallets.find(isPrivySolanaWallet);
  const picoswapEvmAddress = picoswapEvmWallet?.address ?? null;
  const picoswapSolanaAddress = picoswapSolanaWallet?.address ?? null;
  const embeddedSolana = Boolean(solanaWallet && isPrivySolanaWallet(solanaWallet));
  const embeddedEvm = evmWallet?.walletClientType === 'privy';
  const embedded = useMemo(() => ({ solana: embeddedSolana, eip155: embeddedEvm }), [embeddedSolana, embeddedEvm]);

  const ownWallets = useMemo<OwnWallet[]>(() => [
    ...evmWallets.filter((wallet) => wallet.walletClientType !== 'privy')
      .map((wallet) => ({ namespace: 'eip155' as const, address: wallet.address, name: wallet.meta?.name || 'EVM wallet', icon: wallet.meta?.icon || undefined, getProvider: () => wallet.getEthereumProvider() })),
    ...solanaWallets.filter((wallet) => !isPrivySolanaWallet(wallet))
      .map((wallet) => ({ namespace: 'solana' as const, address: wallet.address, name: wallet.standardWallet?.name || 'Solana wallet', icon: (wallet.standardWallet?.icon as string | undefined) || undefined })),
  ].filter((wallet, index, all) => all.findIndex((other) => walletKey(other.address) === walletKey(wallet.address)) === index), [evmWallets, solanaWallets]);
  const tradingWallets = useMemo<TradingWallet[]>(() => [
    ...(picoswapEvmAddress ? [{ namespace: 'eip155' as const, address: picoswapEvmAddress, name: 'PicoSwap', picoswap: true, icon: '/favicon.svg' }] : []),
    ...(picoswapSolanaAddress ? [{ namespace: 'solana' as const, address: picoswapSolanaAddress, name: 'PicoSwap', picoswap: true, icon: '/favicon.svg' }] : []),
    ...ownWallets.map((wallet) => ({ namespace: wallet.namespace, address: wallet.address, name: wallet.name, picoswap: false, icon: wallet.icon })),
  ], [picoswapEvmAddress, picoswapSolanaAddress, ownWallets]);
  const signWithOwnSolana = useCallback(async (address: string, transaction: VersionedTransaction) => {
    // Any connected Solana wallet by address: one the user brought (its window) or a Privy one (no window).
    const wallet = solanaWallets.find((entry) => entry.address === address);
    if (!wallet) throw new Error('Connect that wallet first.');
    const { signedTransaction } = await privySignSolana({ transaction: transaction.serialize(), wallet, chain: 'solana:mainnet' });
    return VersionedTransaction.deserialize(signedTransaction);
  }, [solanaWallets, privySignSolana]);

  const picoswapEvmProvider = useCallback(async () => {
    if (!picoswapEvmWallet) throw new Error('Connect first.');
    return picoswapEvmWallet.getEthereumProvider();
  }, [picoswapEvmWallet]);
  const solanaPublicKey = useMemo(() => solanaAddress ? new PublicKey(solanaAddress) : null, [solanaAddress]);
  const signSolanaTransaction = useCallback(async (transaction: VersionedTransaction) => {
    if (!solanaWallet) throw new Error('Connect a Solana wallet first.');
    const { signedTransaction } = await privySignSolana({ transaction: transaction.serialize(), wallet: solanaWallet, chain: 'solana:mainnet' });
    return VersionedTransaction.deserialize(signedTransaction);
  }, [solanaWallet, privySignSolana]);
  // Signs with one connected wallet by address: a Privy wallet with no window, one the user brought in its own.
  const signWithWallet = useCallback(async (address: string, message: string) => {
    const evm = evmWallets.find((wallet) => wallet.address.toLowerCase() === address.toLowerCase());
    if (evm) {
      const provider = await evm.getEthereumProvider();
      return await provider.request({ method: 'personal_sign', params: [toHex(message), evm.address] }) as string;
    }
    const solana = solanaWallets.find((wallet) => wallet.address === address);
    if (!solana) throw new Error('Connect that wallet first.');
    const { signature } = await privySignSolanaMessage({ message: new TextEncoder().encode(message), wallet: solana });
    return toBase64(signature);
  }, [evmWallets, solanaWallets, privySignSolanaMessage]);

  // Privy reports "logged out" before it has finished ending its login. Connecting again in that moment (owner, 27 Nov:
  // out, then straight back in with Google) left Google’s return to a half-ended login: Privy showed "Authentication
  // failed". So a new connect waits for the logout to finish (never more than 4 seconds).
  const signOutPending = useRef<Promise<void> | null>(null);
  // Restoring never holds pages back for more than 8 seconds (a wallet that never comes back counts as none).
  const [restoreTimedOut, setRestoreTimedOut] = useState(false);
  useEffect(() => { const timer = window.setTimeout(() => setRestoreTimedOut(true), 8000); return () => window.clearTimeout(timer); }, []);
  const [signingOut, setSigningOut] = useState(false);
  const endPrivyLogin = useCallback(async () => {
    const pending = logout().catch(() => undefined);
    signOutPending.current = pending;
    void pending.finally(() => { if (signOutPending.current === pending) signOutPending.current = null; });
    setSigningOut(true);
    try { await Promise.race([pending, new Promise((resolve) => window.setTimeout(resolve, 4000))]); }
    finally { setSigningOut(false); }
  }, [logout]);

  const nothingConnected = !evmWallets.length && !solanaWallets.length;
  const openConnect = useCallback((namespace?: WalletNamespace) => {
    if (!ready || namespace === 'bip122') return;
    const open = () => {
      // The first wallet: Privy's window with every way in (a wallet, or email / Google / X, which makes one).
      if (!namespace && nothingConnected && !authenticated) { connectOrCreateWallet(); return; }
      // One more wallet the user brings (MetaMask, Phantom…).
      connectWallet({ walletChainType: namespace === 'solana' ? 'solana-only' : namespace === 'eip155' ? 'ethereum-only' : 'ethereum-and-solana' });
    };
    if (signOutPending.current) void Promise.race([signOutPending.current, new Promise((resolve) => window.setTimeout(resolve, 4000))]).then(open, open);
    else window.setTimeout(open, 0);
  }, [ready, nothingConnected, authenticated, connectOrCreateWallet, connectWallet]);

  const exportWallet = useCallback((namespace: 'solana' | 'eip155') => {
    if (namespace === 'solana' && picoswapSolanaAddress) void exportSolana({ address: picoswapSolanaAddress });
    if (namespace === 'eip155' && picoswapEvmAddress) void exportEvm({ address: picoswapEvmAddress });
  }, [picoswapSolanaAddress, picoswapEvmAddress, exportSolana, exportEvm]);

  const disconnect = useCallback(async () => {
    // Privy's disconnect only forgets an extension wallet (MetaMask, Rabby…) in this tab: the wallet keeps its permission
    // for the site, so the next visit found it connected again (owner, 28 Nov). Ask the wallet itself to drop it too.
    const brought = evmWallets.filter((wallet) => wallet.walletClientType !== 'privy');
    await Promise.all(brought.map((wallet) => revokeSitePermission(wallet)));
    for (const wallet of brought) { try { wallet.disconnect(); } catch { /* already gone */ } }
    for (const wallet of solanaWallets) if (!isPrivySolanaWallet(wallet)) { try { await wallet.disconnect(); } catch { /* already gone */ } }
    // An email / Google / X wallet goes with its Privy login.
    if (authenticated) await endPrivyLogin();
  }, [evmWallets, solanaWallets, authenticated, endPrivyLogin]);
  const disconnectWallet = useCallback(async (address: string) => {
    const key = walletKey(address);
    if ((picoswapEvmAddress && walletKey(picoswapEvmAddress) === key) || (picoswapSolanaAddress && picoswapSolanaAddress === address)) {
      try { await endPrivyLogin(); return 'removed' as const; } catch { return 'failed' as const; }
    }
    const evm = evmWallets.find((wallet) => wallet.walletClientType !== 'privy' && wallet.address.toLowerCase() === key);
    const sol = solanaWallets.find((wallet) => !isPrivySolanaWallet(wallet) && wallet.address === address);
    if (!evm && !sol) return 'failed' as const;
    try {
      if (evm) { await revokeSitePermission(evm); evm.disconnect(); }
      if (sol) await sol.disconnect();
    } catch { return 'failed' as const; }
    return 'removed' as const;
  }, [picoswapEvmAddress, picoswapSolanaAddress, evmWallets, solanaWallets, endPrivyLogin]);

  // Buy crypto: PicoSwap's own sheet (SwapWorkspace listens for this event), which falls back to Privy's funding window.
  const openBuyCrypto = useCallback(() => {
    if (!solanaAddress && !evmAddress) return false;
    window.dispatchEvent(new CustomEvent('picoswap:buy-crypto'));
    return true;
  }, [solanaAddress, evmAddress]);
  const buyCryptoUrl = useCallback(() => null, []);
  const openBuyCryptoProviders = useCallback(() => {
    if (evmAddress) void fundEvm({ address: evmAddress });
    else if (solanaAddress) void fundSolana({ address: solanaAddress });
  }, [evmAddress, solanaAddress, fundEvm, fundSolana]);

  const solanaRelayWallet = useMemo(() => {
    if (!solanaAddress || !solanaConnection) return undefined;
    const connection = solanaConnection;
    const adaptedWallet = adaptSolanaWallet(
      solanaAddress,
      RELAY_SOLANA_CHAIN_ID,
      connection,
      async (transaction, options) => {
        const signed = await signSolanaTransaction(transaction);
        return { signature: await connection.sendRawTransaction(signed.serialize(), { maxRetries: 3, ...options }) };
      },
    );
    return {
      ...adaptedWallet,
      // The Relay adapter fetches a new blockhash after sending, then uses it
      // to confirm an older transaction. Confirm by signature to avoid false
      // expiry reports for swaps that have already landed.
      handleConfirmTransactionStep: async (txHash: string, chainId: number) => {
        if (chainId !== RELAY_SOLANA_CHAIN_ID) throw new Error('Cannot confirm a transaction on a different Solana chain.');
        // Poll the signature status: confirmTransaction(signature) waits on a websocket our same-origin RPC proxy
        // doesn't serve, so it always ran into its 30 s timeout. One status call a second, up to 90 s.
        const started = Date.now();
        while (Date.now() - started < 90_000) {
          const { value } = await connection.getSignatureStatuses([txHash], { searchTransactionHistory: true }).catch(() => ({ value: [null] }));
          const status = value[0];
          if (status?.err) throw new Error(`Transaction failed: ${JSON.stringify(status.err)}`);
          if (status && (status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized')) {
            return { blockHash: '', blockNumber: status.slot, txHash };
          }
          await new Promise((resolve) => setTimeout(resolve, 1_000));
        }
        throw new Error('Still waiting for Solana to confirm this swap. Check it on Solscan.');
      },
    };
  }, [solanaAddress, signSolanaTransaction]);

  const value = useMemo<WalletSession>(() => ({
    walletEnabled: true,
    activeAddress: evmAddress ?? solanaAddress,
    evmAddress,
    solanaAddress,
    bitcoinAddress: null,
    solanaPublicKey,
    solanaConnection,
    solanaRelayWallet,
    bitcoinRelayWallet: undefined,
    signSolanaTransaction: solanaWallet ? signSolanaTransaction : undefined,
    evmChainId,
    embedded,
    authWindowOpen,
    signingOut,
    restoring: !restoreTimedOut && (!ready || (authenticated && !solanaAddress && !evmAddress)),
    picoswapEvmAddress,
    picoswapSolanaAddress,
    openConnect,
    exportWallet,
    openBuyCrypto,
    buyCryptoUrl,
    openBuyCryptoProviders,
    disconnect,
    disconnectWallet,
    ownWallets,
    tradingWallets,
    preferTradingWallet: prefer,
    signWithWallet: evmWallets.length || solanaWallets.length ? signWithWallet : undefined,
    signWithOwnSolana,
    picoswapEvmProvider,
  }), [evmAddress, solanaAddress, solanaPublicKey, solanaRelayWallet, solanaWallet, signSolanaTransaction, evmChainId, embedded, authWindowOpen, signingOut, restoreTimedOut, ready, authenticated, picoswapEvmAddress, picoswapSolanaAddress, openConnect, exportWallet, openBuyCrypto, buyCryptoUrl, openBuyCryptoProviders, disconnect, disconnectWallet, ownWallets, tradingWallets, prefer, evmWallets.length, solanaWallets.length, signWithWallet, signWithOwnSolana, picoswapEvmProvider]);

  // Dev only: a demo wallet for promo captures and local checks (see lib/dev-demo.ts); production builds never take this path.
  const demo = devDemoWallet();
  const shown = useMemo<WalletSession>(() => (demo ? {
    ...value,
    evmAddress: demo.evm, solanaAddress: demo.solana, bitcoinAddress: demo.bitcoin, activeAddress: demo.evm || demo.solana,
    solanaPublicKey: demo.solana ? new PublicKey(demo.solana) : null,
    ownWallets: [
      ...(demo.evm ? [{ namespace: 'eip155' as const, address: demo.evm, name: 'Demo wallet' }] : []),
      ...(demo.solana ? [{ namespace: 'solana' as const, address: demo.solana, name: 'Demo wallet' }] : []),
    ],
  } : value), [value, demo?.evm, demo?.solana, demo?.bitcoin]);

  return <WalletSessionContext.Provider value={shown}>{children}</WalletSessionContext.Provider>;
}

function relayTheme(theme: Theme): RelayKitTheme {
  // Mirrors the design tokens in src/styles/base.css. The widget sits inside PicoSwap's own
  // swap card, so its background is transparent and its cards use the inset surface.
  const colors = theme === 'light'
    ? { accent: '#0b7a4d', hover: '#075c39', ink: '#ffffff', text: '#0d1913', muted: '#4a5a52', inset: '#eef3f0', raised: '#e3ebe7', line: 'rgba(9, 80, 52, 0.12)' }
    : { accent: '#a4f2ca', hover: '#cffce4', ink: '#05140d', text: '#eef6f2', muted: '#a2b3ab', inset: '#0a100e', raised: '#18221f', line: 'rgba(164, 242, 202, 0.1)' };
  const font = "'Instrument Sans', ui-sans-serif, system-ui, sans-serif";
  return {
    font,
    fontHeading: font,
    primaryColor: colors.accent,
    focusColor: colors.accent,
    subtleBackgroundColor: colors.inset,
    subtleBorderColor: colors.line,
    text: { default: colors.text, subtle: colors.muted },
    buttons: {
      borderRadius: '999px',
      primary: {
        color: colors.ink,
        background: colors.accent,
        hover: { color: colors.ink, background: colors.hover },
      },
      secondary: {
        color: colors.text,
        background: colors.raised,
        hover: { color: colors.text, background: colors.line },
      },
      disabled: { color: colors.muted, background: colors.raised },
    },
    anchor: { color: colors.accent, hover: { color: colors.hover } },
    skeleton: { background: colors.raised },
    input: { borderRadius: '12px', background: 'transparent', color: colors.text },
    widget: {
      background: 'transparent',
      border: 'none',
      borderRadius: '0',
      boxShadow: 'none',
      card: { background: colors.inset, borderRadius: '18px', border: `1px solid ${colors.line}` },
      selector: { background: colors.raised, hover: { background: colors.line } },
    },
    dropdown: { background: theme === 'light' ? '#ffffff' : '#0e1513', borderRadius: '14px', border: `1px solid ${colors.line}` },
    modal: { background: theme === 'light' ? '#ffffff' : '#0e1513', borderRadius: '22px', border: `1px solid ${colors.line}` },
  };
}

function RelayProvider({ children, theme }: { children: ReactNode; theme: Theme }) {
  const { data: chains = emptyRelayChains, isPending } = useQuery({
    queryKey: ['picoswap', 'relay-networks'],
    queryFn: loadRelayNetworks,
    staleTime: 5 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
  const relayOptions = {
    appName,
    baseApiUrl: relayBaseApiUrl(),
    appFees,
    chains,
    themeScheme: theme,
    source: 'picoswap',
    // "Your Tokens" and balances in the swap token selector, answered from our cached Zerion holdings.
    codexConfig: { apiBaseUrl: '/api/wallet-balances' },
  };
  const networkContext = useMemo(() => ({ chains, loading: isPending }), [chains, isPending]);

  return (
    <RelayNetworkContext.Provider value={networkContext}>
      <RelayKitProvider options={relayOptions} theme={relayTheme(theme)}>{children}</RelayKitProvider>
    </RelayNetworkContext.Provider>
  );
}

export function Web3Providers({ children, theme }: { children: ReactNode; theme: Theme }) {
  const config = useMemo(() => privyConfig(theme), [theme]);
  if (!privyAppId || typeof window === 'undefined') {
    return (
      <QueryClientProvider client={queryClient}>
        <RelayProvider theme={theme}>
          <WagmiProvider config={fallbackWagmiConfig}>
            <WalletSessionContext.Provider value={emptyWalletSession}>{children}</WalletSessionContext.Provider>
          </WagmiProvider>
        </RelayProvider>
      </QueryClientProvider>
    );
  }
  return (
    <PrivyProvider appId={privyAppId} config={config}>
      <QueryClientProvider client={queryClient}>
        <RelayProvider theme={theme}>
          <PreferredWalletProvider>
            <PreferredWagmi>
              <PrivyWalletSession>{children}</PrivyWalletSession>
            </PreferredWagmi>
          </PreferredWalletProvider>
        </RelayProvider>
      </QueryClientProvider>
    </PrivyProvider>
  );
}

export const RELAY_FEE_SPLIT_CONFIGURED = feeSplitConfigured;
