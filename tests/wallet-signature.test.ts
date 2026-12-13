import { describe, expect, it } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { Keypair } from '@solana/web3.js';
import nacl from 'tweetnacl';
import { verifyWalletSignature } from '../src/server/wallet-signature';

const message = 'Change your PicoSwap payout wallet\nNew payout wallet (USDC on Base): 0x0000000000000000000000000000000000000001\n';

describe('payout wallet change signatures', () => {
  it('accepts the signed-in EVM wallet and rejects another wallet or another message', async () => {
    const owner = privateKeyToAccount(generatePrivateKey());
    const other = privateKeyToAccount(generatePrivateKey());
    const signature = await owner.signMessage({ message });
    expect(await verifyWalletSignature('eip155', owner.address.toLowerCase(), message, signature)).toBe(true);
    expect(await verifyWalletSignature('eip155', other.address, message, signature)).toBe(false);
    expect(await verifyWalletSignature('eip155', owner.address, message.replace('0001', '0002'), signature)).toBe(false);
  });

  it('accepts a Solana wallet signature (base64) and rejects a tampered one', async () => {
    const keypair = Keypair.generate();
    const signature = Buffer.from(nacl.sign.detached(new TextEncoder().encode(message), keypair.secretKey)).toString('base64');
    expect(await verifyWalletSignature('solana', keypair.publicKey.toBase58(), message, signature)).toBe(true);
    expect(await verifyWalletSignature('solana', Keypair.generate().publicKey.toBase58(), message, signature)).toBe(false);
    expect(await verifyWalletSignature('solana', keypair.publicKey.toBase58(), message, 'bm90LWEtc2lnbmF0dXJl')).toBe(false);
  });

  it('refuses unknown wallet types and malformed input', async () => {
    expect(await verifyWalletSignature('bip122', 'bc1q', message, 'x')).toBe(false);
    expect(await verifyWalletSignature('eip155', '0xnot', message, 'zz')).toBe(false);
  });
});

describe('sign-in message (EIP-4361 / SIWS)', async () => {
  const { signInMessage, signInOrigin } = await import('../src/server/sign-in-message');
  const issuedAt = new Date('2026-11-26T00:00:00.000Z');
  const expiresAt = new Date('2026-11-26T00:05:00.000Z');

  it('names only the configured origin or the local dev server, never a forwarded host', () => {
    process.env.PUBLIC_SWAP_ORIGIN = 'https://swap.example.com';
    expect(signInOrigin(new URL('https://swap.example.com/api/account/session'))).toBe('https://swap.example.com');
    expect(signInOrigin(new URL('http://localhost:4321/api/account/session'))).toBe('http://localhost:4321');
    expect(signInOrigin(new URL('https://evil.up.railway.app/api/account/session'))).toBe('https://swap.example.com');
    delete process.env.PUBLIC_SWAP_ORIGIN;
  });

  it('builds a standard message that verifies', async () => {
    const owner = privateKeyToAccount(generatePrivateKey());
    const message = signInMessage({ origin: 'https://swap.example.com', address: owner.address.toLowerCase(), namespace: 'eip155', nonce: 'a1b2c3d4e5f6a7b8', issuedAt, expiresAt });
    const lines = message.split('\n');
    expect(lines[0]).toBe('swap.example.com wants you to sign in with your Ethereum account:');
    expect(lines[1]).toBe(owner.address); // EIP-55 checksum
    expect(message).toContain('\nURI: https://swap.example.com\nVersion: 1\nChain ID: 8453\nNonce: a1b2c3d4e5f6a7b8\n');
    expect(await verifyWalletSignature('eip155', owner.address.toLowerCase(), message, await owner.signMessage({ message }))).toBe(true);
    const keypair = Keypair.generate();
    const solana = signInMessage({ origin: 'https://swap.example.com', address: keypair.publicKey.toBase58(), namespace: 'solana', nonce: 'a1b2c3d4e5f6a7b8', issuedAt, expiresAt });
    expect(solana.split('\n')[0]).toBe('swap.example.com wants you to sign in with your Solana account:');
    expect(solana).toContain('Chain ID: mainnet');
  });
});
