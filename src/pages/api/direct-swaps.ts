import type { APIRoute } from 'astro';
import { PublicKey } from '@solana/web3.js';
import { database, ensureDatabaseSchema } from '../../server/db';

export const prerender = false;

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const isSolana = (value: string) => { try { return new PublicKey(value).toBase58() === value; } catch { return false; } };

/** Past swaps made through the 0x / Jupiter second quote (removed 4 Dec 2026), still shown in My Activity. */
export const GET: APIRoute = async ({ url }) => {
  const db = database();
  if (!db) return json({ swaps: [] });
  const wallets = (url.searchParams.get('wallets') || '').split(',').map((value) => value.trim()).filter((value) => /^0x[a-fA-F0-9]{40}$/.test(value) || isSolana(value)).slice(0, 4);
  if (!wallets.length) return json({ swaps: [] });
  await ensureDatabaseSchema();
  const { rows } = await db.query(`SELECT tx_hash AS "txHash", source, chain_id::int AS "chainId", wallet_address AS "wallet", sell_symbol AS "sellSymbol", buy_symbol AS "buySymbol",
    sell_amount AS "sellAmount", buy_amount AS "buyAmount", sell_token AS "sellToken", buy_token AS "buyToken", amount_usd AS "amountUsd", created_at AS "createdAt" FROM pico_direct_swaps WHERE wallet_address = ANY($1) ORDER BY created_at DESC LIMIT 200`,
  [wallets.map((wallet) => (wallet.startsWith('0x') ? wallet.toLowerCase() : wallet))]);
  return json({ swaps: rows });
};
