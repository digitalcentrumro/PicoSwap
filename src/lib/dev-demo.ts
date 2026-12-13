/**
 * Dev only: a demo wallet for promo-video captures. Set localStorage `picoswap:demo-wallet` to
 * {"evm":"0x…","solana":"…","bitcoin":"bc1…"} (bitcoin optional) and the app behaves as if those wallets were connected (read-only; nothing can be signed).
 * Never active in production builds.
 */
export function devDemoWallet(): { evm: string | null; solana: string | null; bitcoin: string | null } | null {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null;
  try {
    const value = JSON.parse(window.localStorage.getItem('picoswap:demo-wallet') || 'null');
    return value && (value.evm || value.solana) ? { evm: value.evm ?? null, solana: value.solana ?? null, bitcoin: value.bitcoin ?? null } : null;
  } catch {
    return null;
  }
}
