import { database, ensureDatabaseSchema } from './db';

/**
 * Records a wallet's first sign-in in pico_first_seen (onboarding reads when an account first signed in). Never
 * throws, never slows the sign-in it rides on. Until 4 Dec 2026 this also messaged the owner on Telegram
 * ("New wallet signed in"); that went with the Telegram bot.
 */
const normalizeWallet = (address: string) => (address.toLowerCase().startsWith('0x') ? address.toLowerCase() : address);

export async function noteSignIn(address: string) {
  try {
    const db = database();
    if (!db) return;
    await ensureDatabaseSchema();
    await db.query(`INSERT INTO pico_first_seen (address, kind) VALUES ($1, 'signin') ON CONFLICT DO NOTHING`, [normalizeWallet(address)]);
  } catch (error) { console.error('[first-seen] sign-in record failed', error instanceof Error ? error.message : 'unknown'); }
}
