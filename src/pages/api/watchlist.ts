import type { APIRoute } from 'astro';
import { database } from '../../server/db';
import { sharedRateLimit } from '../../server/redis';
import { sessionAccount } from '../../server/session';
import { clientIp } from '../../server/client-ip';
import { isSupportedSignalToken } from './signals';
import { ensureWatchlistSchema, listAllowance, listLimitMessage, MAX_LISTS, MAX_PER_LIST, newShareCode, normalizeToken, tokenLimitMessage, watchQuotes } from '../../server/watchlist';

export const prerender = false;

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const listName = (value: unknown) => text(value, 32).replace(/[\u0000-\u001f<>]/g, '') || 'Watchlist';
/** Logos are shown through /api/token-image, so only plain https links are kept. */
const logoUrl = (value: unknown) => { const url = text(value, 500); return /^https:\/\/[^\s"'<>]+$/.test(url) ? url : ''; };

type ItemRow = { listId: string; chainId: number; token: string; symbol: string; name: string; logo: string };
const ITEM_COLUMNS = `list_id::text AS "listId", chain_id::int AS "chainId", token, symbol, name, logo`;
const strip = ({ listId: _listId, ...item }: ItemRow) => item;

/**
 * GET: the signed-in account's lists, each with its tokens.
 * GET ?shared=<code>: a shared list (name and tokens only, never whose it is).
 * GET ?tokens=chainId:address,…: live quotes for up to 100 tokens (also for shared lists opened while signed out).
 */
export const GET: APIRoute = async ({ request, url, clientAddress }) => {
  if (await sharedRateLimit('watchlist-read', clientIp(request, clientAddress), 60, 60)) return json({ error: 'Too many requests.' }, 429);
  const asked = url.searchParams.get('tokens');
  if (asked != null) {
    const tokens = asked.split(',').slice(0, MAX_PER_LIST).flatMap((part) => {
      const [chain, token = ''] = part.split(':');
      const chainId = Number(chain);
      return isSupportedSignalToken(chainId, token) ? [{ chainId, token }] : [];
    });
    const quotes = await watchQuotes(tokens).catch(() => new Map());
    return json({ enabled: true, quotes: Object.fromEntries(quotes) });
  }
  const db = database();
  const shared = url.searchParams.get('shared');
  if (shared != null) {
    if (!db || !/^[A-Za-z0-9]{10}$/.test(shared)) return json({ error: 'This list doesn’t exist.' }, 404);
    // Visitors never create the tables: until a signed-in account has used the watchlist, every code is unknown.
    const list = await db.query<{ id: string; name: string }>('SELECT id::text, name FROM pico_watchlists WHERE share_code=$1', [shared]).catch(() => null);
    if (!list?.rowCount) return json({ error: 'This list doesn’t exist.' }, 404);
    const items = await db.query<ItemRow>(`SELECT ${ITEM_COLUMNS} FROM pico_watchlist_items WHERE list_id=$1 ORDER BY created_at DESC LIMIT $2`, [list.rows[0].id, MAX_PER_LIST]);
    return json({ enabled: true, list: { name: list.rows[0].name, items: items.rows.map(strip) } });
  }
  if (!db) return json({ enabled: true, signedIn: false, lists: [] });
  const user = await sessionAccount(request);
  if (!user) return json({ enabled: true, signedIn: false, lists: [] });
  await ensureWatchlistSchema();
  const lists = await db.query<{ id: string; name: string; shareCode: string | null }>(`SELECT id::text, name, share_code AS "shareCode" FROM pico_watchlists
    WHERE account_address=$1 AND account_namespace=$2 ORDER BY created_at, id`, [user.address, user.namespace]);
  const items = lists.rowCount ? await db.query<ItemRow>(`SELECT ${ITEM_COLUMNS} FROM pico_watchlist_items WHERE list_id = ANY($1::bigint[]) ORDER BY created_at DESC`, [lists.rows.map((row) => row.id)]) : { rows: [] as ItemRow[] };
  // How many lists and tokens per list this account's level allows.
  const allowance = await listAllowance(user);
  return json({
    enabled: true, signedIn: true, maxLists: allowance.limit, maxPerList: allowance.perList, allowance, limitMessage: listLimitMessage(allowance), tokenLimitMessage: tokenLimitMessage(allowance),
    lists: lists.rows.map((list) => ({ ...list, items: items.rows.filter((item) => item.listId === list.id).map(strip) })),
  });
};

/**
 * { action: 'create', name } · { action: 'rename', listId, name } · { action: 'delete', listId } · { action: 'share', listId }
 * · { action: 'add', listId?, chainId, token, symbol?, name?, logo? } (no listId: the first list, made if there's none)
 * · { action: 'remove', listId, chainId, token } · { action: 'import', lists: [{ name, items }], merge? } (a new list, or a
 * shared list being saved; merge: true adds into a same-named list instead).
 * Making, changing and sharing need a signed-in account; viewing a shared list (GET ?shared=) doesn't.
 */
export const POST: APIRoute = async ({ request, clientAddress }) => {
  if (await sharedRateLimit('watchlist-write', clientIp(request, clientAddress), 60, 60)) return json({ error: 'Too many changes. Try again shortly.' }, 429);
  const db = database();
  if (!db) return json({ error: 'Watchlist is not configured yet.' }, 503);
  const user = await sessionAccount(request);
  if (!user) return json({ error: 'Sign in first (top right).' }, 401);
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return json({ error: 'Invalid request.' }, 400); }
  await ensureWatchlistSchema();
  const owner = [user.address, user.namespace];
  const allowance = await listAllowance(user);

  const listCount = async () => (await db.query('SELECT count(*)::int AS n FROM pico_watchlists WHERE account_address=$1 AND account_namespace=$2', owner)).rows[0].n as number;
  const createList = async (name: unknown) => (await db.query<{ id: string }>('INSERT INTO pico_watchlists (account_address, account_namespace, name) VALUES ($1,$2,$3) RETURNING id::text', [...owner, listName(name)])).rows[0].id;
  /** The list, only if it's this account's. */
  const ownList = async (value: unknown) => {
    const id = /^\d{1,18}$/.test(String(value ?? '')) ? String(value) : null;
    if (!id) return null;
    const found = await db.query('SELECT 1 FROM pico_watchlists WHERE id=$1 AND account_address=$2 AND account_namespace=$3', [id, ...owner]);
    return found.rowCount ? id : null;
  };
  /** Adds tokens to a list, up to its limit; returns how many were new. */
  const addItems = async (listId: string, items: Record<string, unknown>[]) => {
    let room = allowance.perList - (await db.query('SELECT count(*)::int AS n FROM pico_watchlist_items WHERE list_id=$1', [listId])).rows[0].n;
    let added = 0;
    for (const item of items) {
      if (room <= 0) break;
      const chainId = Number(item?.chainId);
      const token = text(item?.token, 100);
      if (!isSupportedSignalToken(chainId, token)) continue;
      const result = await db.query(`INSERT INTO pico_watchlist_items (list_id, chain_id, token, symbol, name, logo) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
        [listId, chainId, normalizeToken(chainId, token), text(item.symbol, 20), text(item.name, 60), logoUrl(item.logo)]);
      if (result.rowCount) { added += 1; room -= 1; }
    }
    return added;
  };

  switch (body.action) {
    case 'create': {
      if (await listCount() >= allowance.limit) return json({ error: listLimitMessage(allowance) }, 409);
      return json({ ok: true, id: await createList(body.name) });
    }
    case 'rename': {
      const id = await ownList(body.listId);
      if (!id) return json({ error: 'List not found.' }, 404);
      await db.query('UPDATE pico_watchlists SET name=$2 WHERE id=$1', [id, listName(body.name)]);
      return json({ ok: true });
    }
    case 'delete': {
      const id = await ownList(body.listId);
      if (id) await db.query('DELETE FROM pico_watchlists WHERE id=$1', [id]);
      return json({ ok: true });
    }
    case 'share': {
      const id = await ownList(body.listId);
      if (!id) return json({ error: 'List not found.' }, 404);
      const existing = await db.query<{ code: string | null }>('SELECT share_code AS code FROM pico_watchlists WHERE id=$1', [id]);
      if (existing.rows[0]?.code) return json({ ok: true, code: existing.rows[0].code });
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const code = newShareCode();
        const result = await db.query('UPDATE pico_watchlists SET share_code=$2 WHERE id=$1 AND share_code IS NULL AND NOT EXISTS (SELECT 1 FROM pico_watchlists WHERE share_code=$2)', [id, code]);
        if (result.rowCount) return json({ ok: true, code });
      }
      return json({ error: 'Couldn’t make a link. Try again.' }, 500);
    }
    case 'add': {
      const chainId = Number(body.chainId);
      if (!isSupportedSignalToken(chainId, text(body.token, 100))) return json({ error: 'Paste a token address on the chosen chain.' }, 400);
      let id = body.listId == null ? null : await ownList(body.listId);
      if (body.listId != null && !id) return json({ error: 'List not found.' }, 404);
      if (!id) {
        const first = await db.query<{ id: string }>('SELECT id::text FROM pico_watchlists WHERE account_address=$1 AND account_namespace=$2 ORDER BY created_at, id LIMIT 1', owner);
        id = first.rows[0]?.id ?? await createList('Watchlist');
      }
      const added = await addItems(id, [body]);
      if (!added) {
        const full = (await db.query('SELECT count(*)::int AS n FROM pico_watchlist_items WHERE list_id=$1', [id])).rows[0].n >= allowance.perList;
        if (full) return json({ error: tokenLimitMessage(allowance) }, 409);
      }
      return json({ ok: true, listId: id, added });
    }
    case 'remove': {
      const id = await ownList(body.listId);
      if (!id) return json({ error: 'List not found.' }, 404);
      const chainId = Number(body.chainId);
      await db.query('DELETE FROM pico_watchlist_items WHERE list_id=$1 AND chain_id=$2 AND token=$3', [id, chainId, normalizeToken(chainId, text(body.token, 100))]);
      return json({ ok: true });
    }
    case 'import': {
      const incoming = Array.isArray(body.lists) ? (body.lists as Record<string, unknown>[]).slice(0, MAX_LISTS) : [];
      const existing = (await db.query<{ id: string; name: string }>('SELECT id::text, name FROM pico_watchlists WHERE account_address=$1 AND account_namespace=$2', owner)).rows;
      let count = existing.length;
      const ids: string[] = [];
      for (const list of incoming) {
        const items = Array.isArray(list?.items) ? (list.items as Record<string, unknown>[]).slice(0, MAX_PER_LIST) : [];
        // A browser list joins the account's list of the same name; otherwise it becomes a new list (while there's room).
        const same = body.merge === true ? existing.find((row) => row.name.toLowerCase() === listName(list?.name).toLowerCase()) : undefined;
        let id = same?.id;
        if (!id) {
          // No room for another list: say so (it used to stop silently).
          if (count >= allowance.limit) {
            if (!ids.length) return json({ error: listLimitMessage(allowance) }, 409);
            break;
          }
          id = await createList(list?.name);
          count += 1;
        }
        await addItems(id, items);
        ids.push(id);
      }
      return json({ ok: true, ids });
    }
    default:
      return json({ error: 'Invalid request.' }, 400);
  }
};
