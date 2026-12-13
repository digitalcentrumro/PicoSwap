import Redis from 'ioredis';
import { rateLimitKey } from './client-ip';

/** Shared Redis (Railway private network). Everything here degrades to an in-process fallback when
 *  REDIS_URL is unset or Redis is unreachable, so local dev and outages never break requests. */
let client: Redis | null | undefined;
let unavailableUntil = 0;

export function redis(): Redis | null {
  if (client !== undefined) return client;
  const url = (process.env.REDIS_URL || '').trim();
  if (!url) return (client = null);
  // Railway's private network resolves over IPv6; family 0 lets ioredis use either.
  client = new Redis(`${url}${url.includes('?') ? '&' : '?'}family=0`, {
    lazyConnect: false,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 3_000,
  });
  client.on('error', () => { unavailableUntil = Date.now() + 15_000; });
  return client;
}

function usable() {
  const instance = redis();
  return instance && Date.now() >= unavailableUntil && instance.status === 'ready' ? instance : null;
}

const memory = new Map<string, { value: string; expiresAt: number }>();

function memoryGet(key: string) {
  const hit = memory.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) { memory.delete(key); return null; }
  return hit.value;
}

function memorySet(key: string, value: string, ttlSeconds: number) {
  if (memory.size > 5_000) {
    const now = Date.now();
    for (const [k, v] of memory) if (v.expiresAt <= now) memory.delete(k);
    if (memory.size > 5_000) memory.clear();
  }
  memory.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  const instance = usable();
  let raw: string | null = null;
  if (instance) {
    try { raw = await instance.get(`picoswap:${key}`); } catch { raw = null; }
  }
  raw ??= memoryGet(key);
  if (raw == null) return null;
  try { return JSON.parse(raw) as T; } catch { return null; }
}

export async function cacheSet(key: string, value: unknown, ttlSeconds: number) {
  const raw = JSON.stringify(value);
  memorySet(key, raw, ttlSeconds);
  const instance = usable();
  if (instance) {
    try { await instance.set(`picoswap:${key}`, raw, 'EX', Math.max(1, Math.round(ttlSeconds))); } catch { /* memory copy remains */ }
  }
}

const inflight = new Map<string, Promise<unknown>>();

export type CachedOptions = {
  /** Also keep the last good value this long (seconds, on top of the TTL) and serve it when `load` throws,
   *  so a busy or rate-limited upstream returns slightly old data instead of an error. */
  staleSeconds?: number;
  /** Skip the cached copy and load now (the new value replaces it). For a user's own refresh right after a trade. */
  refresh?: boolean;
};

/** Read-through cache: concurrent misses for the same key share one upstream call. With `staleSeconds`, the last
 *  good value is kept in a second key and returned (instead of the error) when a refresh fails. */
export async function cached<T>(key: string, ttlSeconds: number, load: () => Promise<T>, options: CachedOptions = {}): Promise<T> {
  const hit = options.refresh ? null : await cacheGet<T>(key);
  if (hit !== null) return hit;
  const pending = inflight.get(key) as Promise<T> | undefined;
  if (pending) return pending;
  const stale = options.staleSeconds && options.staleSeconds > 0 ? options.staleSeconds : 0;
  const promise = (async () => {
    try {
      const value = await load();
      await cacheSet(key, value, ttlSeconds);
      if (stale) await cacheSet(`stale:${key}`, value, ttlSeconds + stale);
      return value;
    } catch (error) {
      if (stale) {
        const old = await cacheGet<T>(`stale:${key}`);
        if (old !== null) return old;
      }
      throw error;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, promise);
  return promise;
}

/** Fixed-window limiter shared by every app instance. Returns seconds to wait (0 = allowed). */
export async function sharedRateLimit(name: string, rawClientKey: string, limit: number, windowSeconds: number) {
  const clientKey = rateLimitKey(rawClientKey);
  const windowId = Math.floor(Date.now() / (windowSeconds * 1000));
  const key = `rl:${name}:${clientKey}:${windowId}`;
  const retryAfter = Math.max(1, windowSeconds - Math.floor((Date.now() / 1000) % windowSeconds));
  const instance = usable();
  if (instance) {
    try {
      const count = await instance.incr(`picoswap:${key}`);
      if (count === 1) await instance.expire(`picoswap:${key}`, windowSeconds + 1);
      return count > limit ? retryAfter : 0;
    } catch { /* fall through to memory */ }
  }
  const count = Number(memoryGet(key) || 0) + 1;
  memorySet(key, String(count), windowSeconds + 1);
  return count > limit ? retryAfter : 0;
}

/**
 * One provider budget for every server of an instance at once (every service and replica on the same API keys), through Redis (this instance's memory when Redis is down).
 * `perWindow` calls per `windowSeconds`; windows longer than 6 s are also counted in sixths, so no stretch of one window
 * length lets much more than the limit through (a plain fixed window passes a full window's worth on each side of its
 * turn, which sliding-window providers refuse). 0 = go ahead; otherwise seconds to wait.
 */
export async function sharedBudget(name: string, perWindow: number, windowSeconds: number) {
  if (windowSeconds >= 6) {
    const slice = Math.round(windowSeconds / 6);
    const wait = await sharedRateLimit(`${name}-slice`, 'all', Math.max(1, Math.floor(perWindow / 6)), slice);
    if (wait) return wait;
  }
  return sharedRateLimit(name, 'all', perWindow, windowSeconds);
}

/** Single-runner lock for scheduled jobs when more than one instance runs. */
export async function tryLock(name: string, ttlSeconds: number) {
  const instance = usable();
  if (!instance) return true;
  try {
    return (await instance.set(`picoswap:lock:${name}`, String(process.pid), 'EX', ttlSeconds, 'NX')) === 'OK';
  } catch {
    return true;
  }
}
