/**
 * PAYOUT_PREVIOUS_ADDRESSES: payout bot addresses from earlier seeds (PAYOUT_BOT_MNEMONIC), still recognised as
 * PicoSwap's when the Relay ledger is (re-)synced, so fees paid to them keep counting after a seed rotation.
 * Format: comma-separated `rewards:0x…` (old account 0) and/or `reserve:0x…` (old account 1). The role matters:
 * Rewards fees fund the rewards pool, reserve fees count toward the Operations fee that referral earnings use.
 * Recognition only: nothing ever sends from or quotes fees to these addresses (the rail and the quote policy
 * read only the current PUBLIC_RELAY_* recipients).
 */
export type PreviousPayoutAddresses = { rewards: string[]; reserve: string[] };

export function previousPayoutAddresses(): PreviousPayoutAddresses {
  const raw = (process.env.PAYOUT_PREVIOUS_ADDRESSES || import.meta.env.PAYOUT_PREVIOUS_ADDRESSES || '').trim();
  const result: PreviousPayoutAddresses = { rewards: [], reserve: [] };
  const entries = raw.split(',').map((item: string) => item.trim()).filter(Boolean);
  for (const [index, entry] of entries.entries()) {
    const match = /^(rewards|reserve):(0x[0-9a-fA-F]{40})$/.exec(entry);
    // Fail loudly: silently skipping an entry would make a re-sync drop the fees paid to that address.
    // (The entry itself is not echoed, in case something secret was pasted by mistake.)
    if (!match) throw new Error(`PAYOUT_PREVIOUS_ADDRESSES entry ${index + 1} is invalid; expected rewards:0x… or reserve:0x… (comma-separated).`);
    result[match[1] as keyof PreviousPayoutAddresses].push(match[2].toLowerCase());
  }
  return result;
}
