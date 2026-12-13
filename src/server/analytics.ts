import { PostHog } from 'posthog-node';
import { scrubErrorText, scrubStack } from '../lib/public-error';

/** Server-side error tracking into the same PostHog project. No-op without PUBLIC_POSTHOG_KEY. */
let client: PostHog | null | undefined;

function posthog() {
  if (client !== undefined) return client;
  const key = (process.env.PUBLIC_POSTHOG_KEY || import.meta.env.PUBLIC_POSTHOG_KEY || '').trim();
  client = key ? new PostHog(key, { host: process.env.POSTHOG_INGEST_HOST || 'https://eu.i.posthog.com', flushAt: 20, flushInterval: 10_000 }) : null;
  return client;
}

export function captureServerError(error: unknown, context: Record<string, unknown> = {}) {
  try {
    // Scrubbed first: RPC URLs carry API keys, and error reports must never hold them (T4).
    const scrubbed = new Error(scrubErrorText(error instanceof Error ? error.message : String(error)));
    if (error instanceof Error && error.stack) scrubbed.stack = scrubStack(error.stack);
    posthog()?.captureException(scrubbed, 'picoswap-server', context);
  } catch { /* never throw from error reporting */ }
}
