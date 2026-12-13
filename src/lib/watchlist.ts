import { useSyncExternalStore } from 'react';

/**
 * Watchlists: named lists of tokens to come back to and Trade, Limit or
 * DCA later, for a proven wallet (wallet model v3, 4 Dec 2026). They live on the server (/api/watchlist) and can be
 * shared by link; a shared link opens for anyone, saving a copy asks to connect.
 */

export type WatchItem = { chainId: number; token: string; symbol: string; name: string; logo: string };
export type WatchList = { id: string; name: string; shareCode: string | null; items: WatchItem[] };

/** Only the open list's id is remembered in the browser (which tab to show); the lists themselves are the account's. */
const ACTIVE_KEY = 'picoswap:watchlist-active';
const SOLANA = 792703809;
const SIGN_IN = 'Connect first (top right).';
const same = (a: { chainId: number; token: string }, b: { chainId: number; token: string }) =>
  a.chainId === b.chainId && (a.chainId === SOLANA ? a.token === b.token : a.token.toLowerCase() === b.token.toLowerCase());

/** maxLists / limitMessage: how many lists the account's profile level allows (Bronze 2 … Diamond 10; server/watchlist.ts) and what to say at the limit. */
type State = { lists: WatchList[]; activeId: string | null; loaded: boolean; signedIn: boolean; maxLists: number; limitMessage: string };
let state: State = { lists: [], activeId: null, loaded: false, signedIn: false, maxLists: 1, limitMessage: '' };
let account: string | null | undefined;
const listeners = new Set<() => void>();
function update(next: Partial<State>) {
  state = { ...state, ...next };
  if (!state.lists.some((list) => list.id === state.activeId)) state.activeId = state.lists[0]?.id ?? null;
  for (const listener of listeners) listener();
}
const readActive = () => { try { return localStorage.getItem(ACTIVE_KEY); } catch { return null; } };

async function post<T = Record<string, unknown>>(body: unknown): Promise<T> {
  if (!state.signedIn) throw new Error(SIGN_IN);
  const response = await fetch('/api/watchlist', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Couldn’t save. Try again.');
  return data as T;
}

async function reload() {
  const response = await fetch('/api/watchlist', { cache: 'no-store' }).catch(() => null);
  const data = response?.ok ? await response.json().catch(() => null) : null;
  if (!data?.signedIn) return null;
  limits = { maxLists: Number(data.maxLists) || 1, limitMessage: String(data.limitMessage || '') };
  return data.lists as WatchList[];
}
let limits = { maxLists: 1, limitMessage: '' };
async function refresh() { const lists = await reload(); if (lists) update({ lists, ...limits }); }

/** SwapWorkspace calls this with the signed-in account (`namespace:address`), or null when signed out. */
export function setWatchlistAccount(key: string | null) {
  if (typeof window === 'undefined' || account === key) return;
  account = key;
  if (!key) { update({ lists: [], signedIn: false, loaded: true }); return; }
  update({ lists: [], signedIn: false, loaded: false });
  void reload().then((lists) => {
    if (account !== key) return;
    update({ lists: lists ?? [], signedIn: Boolean(lists), loaded: true, activeId: readActive(), ...limits });
  });
}

export function setActiveList(id: string) {
  try { localStorage.setItem(ACTIVE_KEY, id); } catch { /* this visit only */ }
  update({ activeId: id });
}

/** A new list (named "Watchlist 2", "Watchlist 3"… unless a name is given), optionally with tokens; it becomes the open one. */
export async function createList(name?: string, items: WatchItem[] = []) {
  if (state.signedIn && state.lists.length >= state.maxLists && state.limitMessage) throw new Error(state.limitMessage);
  const taken = new Set(state.lists.map((list) => list.name.toLowerCase()));
  let label = name?.trim().slice(0, 32) || 'Watchlist';
  for (let n = 2; taken.has(label.toLowerCase()) && !name; n += 1) label = `Watchlist ${n}`;
  const { ids } = await post<{ ids: string[] }>({ action: 'import', lists: [{ name: label, items }] });
  await refresh();
  if (ids[0]) setActiveList(ids[0]);
}

export async function renameList(id: string, name: string) {
  const label = name.trim().slice(0, 32) || 'Watchlist';
  const previous = state.lists;
  update({ lists: state.lists.map((list) => (list.id === id ? { ...list, name: label } : list)) });
  try { await post({ action: 'rename', listId: id, name: label }); } catch (error) { update({ lists: previous }); throw error; }
}

export async function deleteList(id: string) {
  const previous = state.lists;
  update({ lists: state.lists.filter((list) => list.id !== id) });
  try { await post({ action: 'delete', listId: id }); } catch (error) { update({ lists: previous }); throw error; }
}

/** The list's share link. */
export async function shareList(id: string) {
  let code = state.lists.find((item) => item.id === id)?.shareCode ?? null;
  if (!code) {
    code = (await post<{ code: string }>({ action: 'share', listId: id })).code;
    update({ lists: state.lists.map((item) => (item.id === id ? { ...item, shareCode: code } : item)) });
  }
  return `${window.location.origin}/watchlist?list=${code}`;
}

/** Adds to a list (the open one by default; the server makes a first list when there's none). */
export async function addToWatchlist(item: WatchItem, listId = state.activeId) {
  const target = state.lists.find((list) => list.id === listId);
  if (!target) {
    const { listId: id } = await post<{ listId: string }>({ action: 'add', ...item });
    await refresh();
    setActiveList(id);
    return;
  }
  if (target.items.some((row) => same(row, item))) return;
  const previous = state.lists;
  update({ lists: state.lists.map((list) => (list.id === target.id ? { ...list, items: [item, ...list.items] } : list)) });
  try { await post({ action: 'add', listId: target.id, ...item }); } catch (error) { update({ lists: previous }); throw error; }
}

export async function removeFromWatchlist(item: { chainId: number; token: string }, listId = state.activeId) {
  if (!listId) return;
  const previous = state.lists;
  update({ lists: state.lists.map((list) => (list.id === listId ? { ...list, items: list.items.filter((row) => !same(row, item)) } : list)) });
  try { await post({ action: 'remove', listId, chainId: item.chainId, token: item.token }); } catch (error) { update({ lists: previous }); throw error; }
}

/** A shared list (by its link code), read-only. */
export async function loadSharedList(code: string) {
  const response = await fetch(`/api/watchlist?shared=${encodeURIComponent(code)}`, { cache: 'no-store' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.list) throw new Error(data.error || 'This list doesn’t exist.');
  return data.list as { name: string; items: WatchItem[] };
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const snapshot = () => state;

export function useWatchlists() {
  const current = useSyncExternalStore(subscribe, snapshot, snapshot);
  const active = current.lists.find((list) => list.id === current.activeId) ?? null;
  return { ...current, active };
}
