const DAY_MS = 86_400_000;
const PERIOD_MS = 30 * DAY_MS;
export const WEEKLY_PERIOD_MS = 7 * DAY_MS;
const SETTLEMENT_MS = DAY_MS;
/** Replacing a payout wallet is locked from a season's end until it is paid (the 24-hour settlement window). */
const ADDRESS_LOCK_MS = DAY_MS;

const configuredStart = Date.parse(process.env.REWARDS_START_AT || '2026-11-16T00:00:00.000Z');
export const REWARDS_START_MS = Number.isFinite(configuredStart)
  ? configuredStart
  : Date.parse('2026-11-16T00:00:00.000Z');

/**
 * Season calendar. Seasons are 30 days from REWARDS_START_AT until the weekly start, then 7 days long. Decided 24 Nov
 * 2026: weekly seasons start on launch day, Sunday 13 Dec 2026 00:00 UTC, so Season 1 (16 Nov) closes there, three
 * days early, and is paid on Monday 14 Dec; from then on seasons run Sunday to Sunday and are paid every Monday,
 * together with referrals and contest prizes. REWARDS_WEEKLY_FROM overrides the date (exact, not
 * rounded to a 30-day boundary); REWARDS_WEEKLY_FROM=off keeps 30-day seasons.
 */
const DEFAULT_WEEKLY_FROM = '2026-12-13T00:00:00.000Z';
export type SeasonCalendar = { startMs: number; weeklyFromMs: number | null };

/** The first 30-day boundary at or after `requestedMs` (null = never switch). Kept for reference; the calendar now
 *  switches at the exact weekly start. */
export function weeklyBoundary(startMs: number, requestedMs: number | null) {
  if (requestedMs == null || !Number.isFinite(requestedMs)) return null;
  const periods = Math.max(0, Math.ceil((requestedMs - startMs) / PERIOD_MS));
  return startMs + periods * PERIOD_MS;
}

/** The exact weekly start (null = 30-day seasons forever): REWARDS_WEEKLY_FROM, else the launch-day default. */
export function weeklyStartFrom(raw: string | undefined, startMs = REWARDS_START_MS) {
  const value = (raw ?? '').trim();
  if (/^(off|false|none)$/i.test(value)) return null;
  const ms = Date.parse(value || DEFAULT_WEEKLY_FROM);
  return Number.isFinite(ms) && ms > startMs ? ms : null;
}
export const SEASON_CALENDAR: SeasonCalendar = {
  startMs: REWARDS_START_MS,
  weeklyFromMs: weeklyStartFrom(process.env.REWARDS_WEEKLY_FROM),
};

export type Season = { index: number; start: number; end: number; weekly: boolean };

/** The season that contains `ms` (index 0 = the first season; earlier times fall in season 0's slot arithmetic). */
export function seasonAt(ms: number, calendar: SeasonCalendar = SEASON_CALENDAR): Season {
  const { startMs, weeklyFromMs } = calendar;
  if (weeklyFromMs == null || ms < weeklyFromMs) {
    const index = Math.floor((ms - startMs) / PERIOD_MS);
    const start = startMs + index * PERIOD_MS;
    // The last 30-day season ends where weekly seasons start (Season 1 closes on launch day).
    return { index, start, end: Math.min(start + PERIOD_MS, weeklyFromMs ?? Infinity), weekly: false };
  }
  const monthly = Math.ceil((weeklyFromMs - startMs) / PERIOD_MS);
  const week = Math.floor((ms - weeklyFromMs) / WEEKLY_PERIOD_MS);
  const start = weeklyFromMs + week * WEEKLY_PERIOD_MS;
  return { index: monthly + week, start, end: start + WEEKLY_PERIOD_MS, weekly: true };
}

/** Season by index (the inverse of seasonAt). */
export function seasonByIndex(index: number, calendar: SeasonCalendar = SEASON_CALENDAR): Season {
  const { startMs, weeklyFromMs } = calendar;
  const monthly = weeklyFromMs == null ? Infinity : Math.ceil((weeklyFromMs - startMs) / PERIOD_MS);
  if (index < monthly) {
    const start = startMs + index * PERIOD_MS;
    return { index, start, end: Math.min(start + PERIOD_MS, weeklyFromMs ?? Infinity), weekly: false };
  }
  const start = (weeklyFromMs as number) + (index - monthly) * WEEKLY_PERIOD_MS;
  return { index, start, end: start + WEEKLY_PERIOD_MS, weekly: true };
}

/** SQL for the end of the season a timestamp column belongs to (same calendar as seasonAt). */
export function seasonEndSqlFor(column: string, calendar: SeasonCalendar = SEASON_CALENDAR) {
  const startSeconds = Math.floor(calendar.startMs / 1000);
  const periodSeconds = PERIOD_MS / 1000;
  const monthly = `(to_timestamp(${startSeconds}) + (floor(extract(epoch from (${column} - to_timestamp(${startSeconds}))) / ${periodSeconds}) + 1) * make_interval(secs => ${periodSeconds}))`;
  if (calendar.weeklyFromMs == null) return monthly;
  const weeklySeconds = Math.floor(calendar.weeklyFromMs / 1000);
  const weekSeconds = WEEKLY_PERIOD_MS / 1000;
  const weekly = `(to_timestamp(${weeklySeconds}) + (floor(extract(epoch from (${column} - to_timestamp(${weeklySeconds}))) / ${weekSeconds}) + 1) * make_interval(secs => ${weekSeconds}))`;
  return `(CASE WHEN ${column} < to_timestamp(${weeklySeconds}) THEN LEAST(${monthly}, to_timestamp(${weeklySeconds})) ELSE ${weekly} END)`;
}

export function getNextPayoutSchedule(now = Date.now(), calendar: SeasonCalendar = SEASON_CALENDAR) {
  // The next payout is for the season that was still running one settlement window ago.
  const season = seasonAt(Math.max(calendar.startMs, now - SETTLEMENT_MS), calendar);
  const payoutAt = season.end + SETTLEMENT_MS;
  const addressChangesLockAt = payoutAt - ADDRESS_LOCK_MS;
  return {
    periodStart: new Date(season.start).toISOString(),
    periodEnd: new Date(season.end).toISOString(),
    payoutAt: new Date(payoutAt).toISOString(),
    addressChangesLockAt: new Date(addressChangesLockAt).toISOString(),
    addressChangesLocked: now >= addressChangesLockAt && now < payoutAt,
    weekly: season.weekly,
  };
}
