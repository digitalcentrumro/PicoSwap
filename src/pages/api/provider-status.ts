import type { APIRoute } from 'astro';
import { env } from 'node:process';

export const prerender = false;

const isEvmAddress = (value: string | undefined) => Boolean(value && /^0x[a-fA-F0-9]{40}$/.test(value));
const getServerEnv = (name: string, staticValue?: string) => (env[name] || staticValue || '').trim();

export const GET: APIRoute = async () => {
  const wallet = Boolean(getServerEnv('PUBLIC_PRIVY_APP_ID', import.meta.env.PUBLIC_PRIVY_APP_ID));
  const relay = Boolean(getServerEnv('RELAY_API_KEY', import.meta.env.RELAY_API_KEY)) || import.meta.env.DEV;
  const operationsFee = isEvmAddress(getServerEnv('PUBLIC_RELAY_OPERATIONS_FEE_RECIPIENT', import.meta.env.PUBLIC_RELAY_OPERATIONS_FEE_RECIPIENT));
  const alchemy = Boolean(getServerEnv('ALCHEMY_API_KEY', import.meta.env.ALCHEMY_API_KEY) || getServerEnv('ALCHEMY_SOLANA_RPC_URL', import.meta.env.ALCHEMY_SOLANA_RPC_URL));
  // Every swap fee goes to Operations (swap fees of 4 Dec 2026); the reward wallets are no longer needed.
  const feeSplit = operationsFee;
  const missingSetup = [
    ...(!wallet ? ['Privy app ID'] : []),
    ...(!relay ? ['Relay API key'] : []),
    ...(!operationsFee ? ['Platform operations EVM claim address'] : []),
  ];

  return new Response(JSON.stringify({
    wallet,
    relay,
    feeSplit,
    alchemy,
    tradingReady: wallet && relay && feeSplit,
    missingSetup,
  }), {
    status: 200,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
};
