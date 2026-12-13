import { PublicKey } from '@solana/web3.js';

/**
 * The Solana fee wallet (PUBLIC_JUPITER_FEE_WALLET) and its token accounts, for the fee-accounts page and the wallet
 * proofs. The 0x / Jupiter second quote that used to pay into it was removed on 4 Dec 2026 (owner).
 */
const env = (name: string) => (process.env[name] || (import.meta.env as Record<string, string | undefined>)[name] || '').trim();

const WSOL_MINT = 'So11111111111111111111111111111111111111112';
const TOKEN_PROGRAM = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const ATA_PROGRAM = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');

/** Mints the Solana fee wallet collects in. */
export const SOLANA_FEE_MINTS: Record<string, string> = {
  USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  USDT: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
  SOL: WSOL_MINT,
};

export function solanaFeeWallet() {
  try { return new PublicKey(env('PUBLIC_JUPITER_FEE_WALLET')); } catch { return null; }
}

export function feeTokenAccount(owner: PublicKey, mint: string) {
  return PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM.toBuffer(), new PublicKey(mint).toBuffer()], ATA_PROGRAM)[0];
}
