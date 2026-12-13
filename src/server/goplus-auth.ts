import { createHash } from 'node:crypto';

type GoPlusTokenResponse = {
  code?: number | string;
  result?: { access_token?: string; expires_in?: number | string };
  access_token?: string;
  expires_in?: number | string;
};

// Astro's dev server loads .env files into import.meta.env, not process.env; production uses process.env.
const setting = (name: string) => process.env[name] ?? (import.meta.env as Record<string, string | undefined>)[name];

let cachedToken: { value: string; expiresAt: number } | null = null;
let tokenRequest: Promise<string> | null = null;

async function requestGoPlusAccessToken() {
  const appKey = setting('GOPLUS_APP_KEY')?.trim() ?? '';
  const appSecret = setting('GOPLUS_APP_SECRET')?.trim() ?? '';
  if (!appKey || !appSecret) throw new Error('GoPlus app credentials are incomplete.');

  const time = String(Math.floor(Date.now() / 1000));
  const sign = createHash('sha1').update(`${appKey}${time}${appSecret}`).digest('hex');
  const response = await fetch('https://api.gopluslabs.io/api/v1/token', {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({ app_key: appKey, time, sign }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`GoPlus token request returned ${response.status}.`);

  const body = await response.json() as GoPlusTokenResponse;
  const result = body.result ?? body;
  const value = typeof result.access_token === 'string' ? result.access_token : '';
  const expiresIn = Number(result.expires_in);
  if (Number(body.code) !== 1 || !value || !Number.isFinite(expiresIn) || expiresIn <= 60) {
    throw new Error('GoPlus did not issue a valid access token.');
  }

  cachedToken = { value, expiresAt: Date.now() + expiresIn * 1000 };
  return value;
}

async function getGoPlusAccessToken() {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 30_000) return cachedToken.value;
  if (!tokenRequest) {
    tokenRequest = requestGoPlusAccessToken().finally(() => { tokenRequest = null; });
  }
  return tokenRequest;
}

export async function getGoPlusAuthorization() {
  const appKey = setting('GOPLUS_APP_KEY')?.trim() ?? '';
  const appSecret = setting('GOPLUS_APP_SECRET')?.trim() ?? '';
  // GoPlus expects the raw access token in the Authorization header; a "Bearer " prefix fails with code 4012.
  if (appKey || appSecret) return await getGoPlusAccessToken();

  const preIssuedToken = setting('GOPLUS_API_KEY')?.trim();
  return preIssuedToken || null;
}

/** Drop the cached token, e.g. after GoPlus rejects it, so the next call signs a fresh one. */
export function resetGoPlusAuthorization() {
  cachedToken = null;
}
