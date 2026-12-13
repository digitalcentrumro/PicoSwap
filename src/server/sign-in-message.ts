import { getAddress } from 'viem';
import { siteOrigins } from '../lib/site';

const LOCAL_HOSTS = /^(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/;

/** The site named in the sign-in message: the configured origin (PUBLIC_SWAP_ORIGIN), or the local dev server. Never a
 *  host taken from forwarded headers, so a look-alike deployment can't get a message that names itself. */
export function signInOrigin(url: URL) {
  const configured = siteOrigins().swap;
  if (LOCAL_HOSTS.test(url.host)) return url.origin;
  try { if (url.host === new URL(configured).host) return url.origin; } catch { /* fall through */ }
  return configured;
}

/**
 * The sign-in message in the standard Sign-In with Ethereum format (EIP-4361), and its Solana twin (SIWS). Wallets
 * such as MetaMask and Phantom read this format and warn when the site asking for the signature isn't the one named
 * on the first line, so a phishing page can't quietly collect a sign-in.
 */
export function signInMessage(input: { origin: string; address: string; namespace: 'eip155' | 'solana'; nonce: string; issuedAt: Date; expiresAt: Date }) {
  const domain = new URL(input.origin).host;
  const evm = input.namespace === 'eip155';
  return [
    `${domain} wants you to sign in with your ${evm ? 'Ethereum' : 'Solana'} account:`,
    evm ? getAddress(input.address) : input.address,
    '',
    'Sign in to PicoSwap. This only proves you own this wallet and does not authorize a transaction.',
    '',
    `URI: ${input.origin}`,
    'Version: 1',
    `Chain ID: ${evm ? 8453 : 'mainnet'}`,
    `Nonce: ${input.nonce}`,
    `Issued At: ${input.issuedAt.toISOString()}`,
    `Expiration Time: ${input.expiresAt.toISOString()}`,
  ].join('\n');
}
