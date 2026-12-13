import type { Config } from 'wagmi';
import { getAccount, getWalletClient, switchChain } from 'wagmi/actions';
import type { WalletClient } from 'viem';

/**
 * A wallet client for `chainId`, fetched at the moment it's needed.
 * Switches the EVM wallet to that network first, then asks wagmi for a fresh client, so a page that
 * rendered while the wallet sat on another network (or while the Solana wallet was the active one) still works.
 */
export async function evmWalletFor(config: Config, chainId: number, owner?: string | null): Promise<WalletClient> {
  const account = getAccount(config);
  if (account.status !== 'connected' || !account.address) {
    throw new Error('Connect an EVM wallet (like MetaMask) to continue.');
  }
  if (owner && account.address.toLowerCase() !== owner.toLowerCase()) {
    throw new Error(`Switch your EVM wallet to ${owner.slice(0, 6)}…${owner.slice(-4)} and try again.`);
  }
  if (account.chainId !== chainId) {
    try { await switchChain(config, { chainId }); }
    catch { throw new Error('Approve the network switch in your wallet, then try again.'); }
  }
  let client: WalletClient;
  try {
    client = await getWalletClient(config, { chainId, account: account.address }) as WalletClient;
  } catch {
    throw new Error('Open your EVM wallet, unlock it, and try again.');
  }
  // wagmi's chain can be stale (MetaMask keeps a network per site), so check the wallet itself.
  const actual = await client.getChainId().catch(() => chainId);
  if (actual !== chainId) {
    try { await client.switchChain({ id: chainId }); }
    catch { throw new Error('Approve the network switch in your wallet, then try again.'); }
  }
  return client;
}

const isNotAuthorized = (cause: unknown) => {
  const error = cause as { code?: number; cause?: { code?: number }; message?: string } | null;
  return error?.code === 4100 || error?.cause?.code === 4100 || /not been authorized/i.test(error?.message ?? '');
};

/**
 * Runs a wallet action and, if MetaMask answers 4100 (this site isn't allowed to use the account or network),
 * asks the wallet to re-confirm the site's permissions once, then tries again. The wallet shows its own
 * permission screen, where the person picks the account and networks; nothing is granted without them.
 */
export async function withWalletPermission<T>(client: WalletClient, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (cause) {
    if (!isNotAuthorized(cause)) throw cause;
    await client.request({ method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] } as never);
    return run();
  }
}
