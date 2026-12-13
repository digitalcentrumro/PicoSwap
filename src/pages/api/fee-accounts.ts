import type { APIRoute } from 'astro';
import { feeTokenAccount, SOLANA_FEE_MINTS, solanaFeeWallet } from '../../server/solana-fee-wallet';

export const prerender = false;

const env = (name: string) => (process.env[name] || '').trim();

/** The Solana fee wallet's token accounts for Jupiter fees (USDC, USDT, wrapped SOL) and whether each exists. */
export const GET: APIRoute = async () => {
  const wallet = solanaFeeWallet();
  if (!wallet) return Response.json({ configured: false, accounts: [] });
  const accounts = Object.entries(SOLANA_FEE_MINTS).map(([symbol, mint]) => ({ symbol, mint, account: feeTokenAccount(wallet, mint).toBase58() }));
  const rpc = env('ALCHEMY_SOLANA_RPC_URL') || env('SOLANA_RPC_FALLBACK_URL') || 'https://api.mainnet-beta.solana.com';
  let exists: boolean[] = accounts.map(() => false);
  try {
    const response = await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(8_000),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getMultipleAccounts', params: [accounts.map((item) => item.account), { encoding: 'base64' }] }) });
    const body = await response.json() as { result?: { value: unknown[] } };
    exists = (body.result?.value ?? []).map(Boolean);
  } catch { /* shown as missing */ }
  return Response.json({ configured: true, owner: wallet.toBase58(), accounts: accounts.map((item, index) => ({ ...item, exists: Boolean(exists[index]) })) }, { headers: { 'Cache-Control': 'no-store' } });
};
