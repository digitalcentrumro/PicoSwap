import type { APIRoute } from 'astro';
import { sessionAccount } from '../../server/session';
import { sharedRateLimit } from '../../server/redis';
import { clientIp } from '../../server/client-ip';
import { completeOnboarding, onboardingStatus } from '../../server/onboarding';

export const prerender = false;

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/** GET: { signedIn, needed, handle: null, suggestedHandle: null } for the signed-in wallet (server/onboarding.ts). */
export const GET: APIRoute = async ({ request, clientAddress }) => {
  if (await sharedRateLimit('onboarding-read', clientIp(request, clientAddress), 60, 60)) return json({ error: 'Too many requests.' }, 429);
  const user = await sessionAccount(request);
  if (!user) return json({ signedIn: false, needed: false });
  try { return json({ signedIn: true, ...(await onboardingStatus(user)) }); }
  catch { return json({ signedIn: true, needed: false }); }
};

/** POST { action: 'complete' } records the finish. */
export const POST: APIRoute = async ({ request, clientAddress }) => {
  if (await sharedRateLimit('onboarding-write', clientIp(request, clientAddress), 30, 60)) return json({ error: 'Too many requests.' }, 429);
  const user = await sessionAccount(request);
  if (!user) return json({ error: 'Sign in first.' }, 401);
  const body = await request.json().catch(() => ({})) as { action?: unknown };
  if (body.action === 'complete') { await completeOnboarding(user); return json({ ok: true }); }
  return json({ error: 'Invalid request.' }, 400);
};
