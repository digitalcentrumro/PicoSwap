import { cached } from './redis';
import { jupiterFetch } from './jupiter-api';

/** Jupiter's Organic Score (0-100) measures how much of a Solana token's trading and holder activity is
 *  real rather than bots or wash trading. Free public endpoint; cached 10 minutes per token. */
export type OrganicScore = { score: number; label: 'high' | 'medium' | 'low' | string; verified: boolean };

export async function loadOrganicScore(mint: string): Promise<OrganicScore | null> {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) return null;
  try {
    return await cached(`jup-organic:${mint}`, 600, async () => {
      const response = await jupiterFetch('background', `tokens/v2/search?query=${encodeURIComponent(mint)}`, { signal: AbortSignal.timeout(5_000) });
      if (!response.ok) throw new Error(`jupiter ${response.status}`);
      const rows = await response.json() as Array<{ id?: string; organicScore?: number; organicScoreLabel?: string; isVerified?: boolean }>;
      const row = rows.find((item) => item.id === mint);
      if (!row || typeof row.organicScore !== 'number') return null;
      return { score: Math.round(row.organicScore), label: String(row.organicScoreLabel || ''), verified: Boolean(row.isVerified) };
    });
  } catch {
    return null;
  }
}
