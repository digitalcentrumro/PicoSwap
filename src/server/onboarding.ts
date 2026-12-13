import { database, ensureDatabaseSchema, normalizeAccountAddress } from './db';

/**
 * Onboarding: one full-screen welcome for new accounts. Never for accounts that existed before it shipped (ONBOARDING_FROM), and never
 * again once finished (pico_onboarding). Steps live in the page (components/OnboardingScreen.tsx); the server only says
 * whether it is needed and records the finish. Keyed by the signed-in wallet (wallet model v3, 4 Dec 2026: no accounts,
 * no usernames).
 */
type Account = { address: string; namespace: string };

const env = (name: string) => (process.env[name] ?? (import.meta.env as Record<string, string | undefined> | undefined)?.[name] ?? '').trim();
/** Accounts first seen before this moment are "known users" and never see onboarding. */
export const ONBOARDING_FROM_MS = (() => {
  const parsed = Date.parse(env('ONBOARDING_FROM') || '2026-11-28T18:00:00Z');
  return Number.isFinite(parsed) ? parsed : Date.parse('2026-11-28T18:00:00Z');
})();

let schema: Promise<void> | null = null;
function ensureOnboardingSchema() {
  const db = database()!;
  schema ??= db.query(`CREATE TABLE IF NOT EXISTS pico_onboarding (
      address text NOT NULL, namespace text NOT NULL, completed_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (address, namespace))`).then(() => undefined).catch((error) => { schema = null; throw error; });
  return schema;
}

/** `handle` and `suggestedHandle` stay null (usernames were removed); kept so older app versions read the same shape. */
export type OnboardingStatus = { needed: boolean; handle: null; suggestedHandle: null };

/** Whether this wallet still needs onboarding. */
export async function onboardingStatus(account: Account): Promise<OnboardingStatus> {
  const db = database();
  if (!db) return { needed: false, handle: null, suggestedHandle: null };
  await ensureDatabaseSchema();
  await ensureOnboardingSchema();
  const key = normalizeAccountAddress(account.address, account.namespace);
  const [done, firstSeen] = await Promise.all([
    db.query('SELECT 1 FROM pico_onboarding WHERE address=$1 AND namespace=$2', [key, account.namespace]),
    db.query(`SELECT MIN(first_at) AS at FROM pico_first_seen WHERE kind='signin' AND address = ANY($1)`, [[key, key.toLowerCase()]]).catch(() => ({ rows: [] as Array<{ at: Date | null }> })),
  ]);
  const firstAt = firstSeen.rows[0]?.at ? new Date(firstSeen.rows[0].at).getTime() : null;
  // No sign-in recorded yet means this is the very first one (it is being recorded right now): new.
  const needed = !done.rowCount && (firstAt === null || firstAt >= ONBOARDING_FROM_MS);
  return { needed, handle: null, suggestedHandle: null };
}

/** Records the finish: onboarding never shows again for this account, on either site. */
export async function completeOnboarding(account: Account) {
  const db = database()!;
  await ensureOnboardingSchema();
  await db.query('INSERT INTO pico_onboarding (address, namespace) VALUES ($1,$2) ON CONFLICT DO NOTHING', [normalizeAccountAddress(account.address, account.namespace), account.namespace]);
}
