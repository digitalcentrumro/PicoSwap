import { createPublicClient, createWalletClient, custom, encodeFunctionData, http, parseUnits, type Chain } from 'viem';
import { arbitrum, base, mainnet } from 'viem/chains';
import { Buffer } from 'buffer';
import { ComputeBudgetProgram, PublicKey, SystemProgram, TransactionInstruction, TransactionMessage, VersionedTransaction, type Connection } from '@solana/web3.js';

/**
 * Moving money between the user's own wallets and their PicoSwap wallets (owner, 27 Nov: PicoSwap wallets do the
 * trading; MetaMask, Phantom and the like only Deposit and Withdraw). Plain transfers of each network's coin and of
 * USDC, nothing else: no swap, no fee. EVM through viem with the wallet's own provider; Solana built here (a SOL transfer,
 * or a USDC transfer that first creates the receiver's USDC account if it has none).
 */
export type TransferNetwork = { id: 'solana' | 'base' | 'arbitrum' | 'ethereum'; label: string; namespace: 'solana' | 'eip155'; chain?: Chain; native: string; usdc: string };
export const TRANSFER_NETWORKS: TransferNetwork[] = [
  { id: 'solana', label: 'Solana', namespace: 'solana', native: 'SOL', usdc: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' },
  { id: 'base', label: 'Base', namespace: 'eip155', chain: base, native: 'ETH', usdc: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' },
  { id: 'arbitrum', label: 'Arbitrum', namespace: 'eip155', chain: arbitrum, native: 'ETH', usdc: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831' },
  { id: 'ethereum', label: 'Ethereum', namespace: 'eip155', chain: mainnet, native: 'ETH', usdc: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' },
];
export type TransferAsset = 'native' | 'usdc';
/** What to leave behind for network fees when sending the whole balance of the network's own coin. */
export const NATIVE_RESERVE: Record<TransferNetwork['id'], number> = { solana: 0.003, base: 0.0002, arbitrum: 0.0002, ethereum: 0.002 };

const ERC20 = [
  { type: 'function', name: 'transfer', stateMutability: 'nonpayable', inputs: [{ name: 'to', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [{ type: 'bool' }] },
  { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'owner', type: 'address' }], outputs: [{ type: 'uint256' }] },
] as const;
const evmPublic = (network: TransferNetwork) => createPublicClient({ chain: network.chain, transport: http(new URL(`/api/alchemy/${network.chain!.id}`, window.location.origin).toString()) });

const TOKEN_PROGRAM = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const ASSOCIATED_TOKEN_PROGRAM = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const USDC_DECIMALS = 6;
const tokenAccount = (owner: PublicKey, mint: PublicKey) => PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM.toBuffer(), mint.toBuffer()], ASSOCIATED_TOKEN_PROGRAM)[0];

/** Balance of the network's coin or USDC, in whole units. */
export async function transferBalance(network: TransferNetwork, asset: TransferAsset, owner: string, connection?: Connection): Promise<number> {
  if (network.namespace === 'solana') {
    if (!connection) return 0;
    const key = new PublicKey(owner);
    if (asset === 'native') return (await connection.getBalance(key)) / 1e9;
    const account = tokenAccount(key, new PublicKey(network.usdc));
    const info = await connection.getTokenAccountBalance(account).catch(() => null);
    return Number(info?.value.uiAmount ?? 0);
  }
  const client = evmPublic(network);
  if (asset === 'native') return Number(await client.getBalance({ address: owner as `0x${string}` })) / 1e18;
  const raw = await client.readContract({ address: network.usdc as `0x${string}`, abi: ERC20, functionName: 'balanceOf', args: [owner as `0x${string}`] });
  return Number(raw) / 10 ** USDC_DECIMALS;
}

/** EVM transfer signed by `provider` (the user's wallet for a deposit, the PicoSwap wallet for a withdrawal). Returns the hash. */
export async function sendEvmTransfer(input: { network: TransferNetwork; asset: TransferAsset; from: string; to: string; amount: string; provider: unknown; onSent?: (hash: string) => void }) {
  const { network, asset, from, to, amount } = input;
  const chain = network.chain!;
  const provider = input.provider as { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> };
  // The wallet has to be on the right network first (MetaMask asks once if it isn't).
  try { await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: `0x${chain.id.toString(16)}` }] }); } catch { /* already on it, or the wallet switches by itself */ }
  const wallet = createWalletClient({ account: from as `0x${string}`, chain, transport: custom(provider) });
  const hash = asset === 'native'
    ? await wallet.sendTransaction({ to: to as `0x${string}`, value: parseUnits(amount, 18), chain })
    : await wallet.sendTransaction({ to: network.usdc as `0x${string}`, data: encodeFunctionData({ abi: ERC20, functionName: 'transfer', args: [to as `0x${string}`, parseUnits(amount, USDC_DECIMALS)] }), chain });
  input.onSent?.(hash);
  const receipt = await evmPublic(network).waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== 'success') throw new Error('The transfer failed on-chain. Nothing was moved.');
  return hash;
}

/** Solana transfer: built here, signed by `sign` (the user's wallet or the PicoSwap wallet), sent and confirmed. */
export async function sendSolanaTransfer(input: { network: TransferNetwork; asset: TransferAsset; from: string; to: string; amount: string; connection: Connection; sign: (transaction: VersionedTransaction) => Promise<VersionedTransaction>; onSent?: (signature: string) => void }) {
  const { asset, connection } = input;
  const from = new PublicKey(input.from);
  const to = new PublicKey(input.to);
  const instructions: TransactionInstruction[] = [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 })];
  if (asset === 'native') {
    instructions.push(SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports: BigInt(Math.round(Number(input.amount) * 1e9)) }));
  } else {
    const mint = new PublicKey(input.network.usdc);
    const source = tokenAccount(from, mint);
    const destination = tokenAccount(to, mint);
    // The receiver's USDC account, if it has none yet (create-idempotent: harmless when it exists).
    instructions.push(new TransactionInstruction({
      programId: ASSOCIATED_TOKEN_PROGRAM, data: Buffer.from([1]),
      keys: [
        { pubkey: from, isSigner: true, isWritable: true }, { pubkey: destination, isSigner: false, isWritable: true },
        { pubkey: to, isSigner: false, isWritable: false }, { pubkey: mint, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false }, { pubkey: TOKEN_PROGRAM, isSigner: false, isWritable: false },
      ],
    }));
    // TransferChecked: instruction 12, amount (u64, little-endian), decimals.
    const data = Buffer.alloc(10);
    data.writeUInt8(12, 0);
    data.writeBigUInt64LE(parseUnits(input.amount, USDC_DECIMALS), 1);
    data.writeUInt8(USDC_DECIMALS, 9);
    instructions.push(new TransactionInstruction({
      programId: TOKEN_PROGRAM, data,
      keys: [
        { pubkey: source, isSigner: false, isWritable: true }, { pubkey: mint, isSigner: false, isWritable: false },
        { pubkey: destination, isSigner: false, isWritable: true }, { pubkey: from, isSigner: true, isWritable: false },
      ],
    }));
  }
  const { blockhash } = await connection.getLatestBlockhash('confirmed');
  const message = new TransactionMessage({ payerKey: from, recentBlockhash: blockhash, instructions }).compileToV0Message();
  const signed = await input.sign(new VersionedTransaction(message));
  const signature = await connection.sendRawTransaction(signed.serialize(), { maxRetries: 3 });
  input.onSent?.(signature);
  // Status polling (our RPC proxy has no websocket for confirmTransaction).
  const started = Date.now();
  while (Date.now() - started < 90_000) {
    const { value } = await connection.getSignatureStatuses([signature], { searchTransactionHistory: true }).catch(() => ({ value: [null] }));
    const status = value[0];
    if (status?.err) throw new Error('The transfer failed on Solana. Nothing was moved.');
    if (status && (status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized')) return signature;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error('Still waiting for Solana to confirm. Check it on Solscan.');
}
