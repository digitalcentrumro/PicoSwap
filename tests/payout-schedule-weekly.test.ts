import { describe, expect, it } from 'vitest';
import { getNextPayoutSchedule, seasonAt, seasonByIndex, seasonEndSqlFor, weeklyBoundary, weeklyStartFrom, type SeasonCalendar } from '../src/server/payout-schedule';

const DAY = 86_400_000;
const START = Date.parse('2026-11-16T00:00:00.000Z');
const monthly: SeasonCalendar = { startMs: START, weeklyFromMs: null };

describe('season calendar', () => {
  it('keeps 30-day seasons when weekly seasons are not configured', () => {
    expect(seasonAt(START + 5 * DAY, monthly)).toEqual({ index: 0, start: START, end: START + 30 * DAY, weekly: false });
    expect(seasonAt(START + 31 * DAY, monthly).start).toBe(START + 30 * DAY);
    expect(seasonByIndex(3, monthly).start).toBe(START + 90 * DAY);
    expect(getNextPayoutSchedule(START + 10 * DAY, monthly).payoutAt).toBe(new Date(START + 31 * DAY).toISOString());
  });

  it('switches at the first 30-day boundary at or after REWARDS_WEEKLY_FROM, never mid-season', () => {
    // Requested mid-season 1 (16 Dec → 15 Jan): the running season keeps its 30 days.
    const boundary = weeklyBoundary(START, Date.parse('2026-12-20T00:00:00Z'));
    expect(boundary).toBe(START + 60 * DAY);
    // Requested exactly on a boundary: switches right there.
    expect(weeklyBoundary(START, START + 30 * DAY)).toBe(START + 30 * DAY);
  });

  it('runs 7-day seasons after the boundary with continuous indexes', () => {
    const calendar: SeasonCalendar = { startMs: START, weeklyFromMs: START + 60 * DAY };
    const lastMonthly = seasonAt(START + 60 * DAY - 1, calendar);
    expect(lastMonthly).toEqual({ index: 1, start: START + 30 * DAY, end: START + 60 * DAY, weekly: false });
    const firstWeekly = seasonAt(START + 60 * DAY, calendar);
    expect(firstWeekly).toEqual({ index: 2, start: START + 60 * DAY, end: START + 67 * DAY, weekly: true });
    expect(seasonAt(START + 75 * DAY, calendar)).toEqual({ index: 4, start: START + 74 * DAY, end: START + 81 * DAY, weekly: true });
    for (const index of [0, 1, 2, 3, 10]) expect(seasonAt(seasonByIndex(index, calendar).start, calendar).index).toBe(index);
  });

  it('pays the last 30-day season, then every week, one day after each season ends', () => {
    const calendar: SeasonCalendar = { startMs: START, weeklyFromMs: START + 60 * DAY };
    expect(getNextPayoutSchedule(START + 59 * DAY, calendar).payoutAt).toBe(new Date(START + 61 * DAY).toISOString());
    // Settlement day of the last monthly season: that payout is still next.
    expect(getNextPayoutSchedule(START + 60 * DAY + 12 * 3600_000, calendar).payoutAt).toBe(new Date(START + 61 * DAY).toISOString());
    const weekly = getNextPayoutSchedule(START + 62 * DAY, calendar);
    expect(weekly.payoutAt).toBe(new Date(START + 68 * DAY).toISOString());
    expect(weekly.weekly).toBe(true);
  });

  it('builds the same SQL as before for monthly seasons and a CASE once weekly', () => {
    expect(seasonEndSqlFor('s.created_at', monthly)).not.toContain('CASE');
    const sql = seasonEndSqlFor('s.created_at', { startMs: START, weeklyFromMs: START + 60 * DAY });
    expect(sql).toContain('CASE WHEN s.created_at < to_timestamp(');
    expect(sql).toContain('make_interval(secs => 604800)');
  });

  it('launch-day weeks: Season 1 closes on Sunday 13 Dec 2026 and every week after is paid on a Monday', () => {
    const LAUNCH = Date.parse('2026-12-13T00:00:00.000Z');
    expect(weeklyStartFrom(undefined, START)).toBe(LAUNCH); // the default
    expect(weeklyStartFrom('off', START)).toBeNull();
    expect(weeklyStartFrom('2027-01-03T00:00:00Z', START)).toBe(Date.parse('2027-01-03T00:00:00Z'));
    const calendar: SeasonCalendar = { startMs: START, weeklyFromMs: LAUNCH };
    // Season 1: 16 Nov to 13 Dec (27 days), paid Monday 14 Dec.
    expect(seasonAt(START + 5 * DAY, calendar)).toEqual({ index: 0, start: START, end: LAUNCH, weekly: false });
    expect(seasonByIndex(0, calendar).end).toBe(LAUNCH);
    const season1 = getNextPayoutSchedule(Date.parse('2026-12-10T12:00:00Z'), calendar);
    expect(season1.payoutAt).toBe('2026-12-14T00:00:00.000Z');
    expect(season1.addressChangesLockAt).toBe('2026-12-13T00:00:00.000Z');
    expect(season1.addressChangesLocked).toBe(false);
    expect(getNextPayoutSchedule(Date.parse('2026-12-13T13:00:00Z'), calendar).addressChangesLocked).toBe(true); // settlement day
    // Week 1 starts at launch: 13 Dec to 20 Dec, paid Monday 21 Dec; then every Monday.
    expect(seasonAt(Date.parse('2026-12-13T13:00:00Z'), calendar)).toEqual({ index: 1, start: LAUNCH, end: LAUNCH + 7 * DAY, weekly: true });
    expect(getNextPayoutSchedule(Date.parse('2026-12-15T09:00:00Z'), calendar).payoutAt).toBe('2026-12-21T00:00:00.000Z');
    expect(getNextPayoutSchedule(Date.parse('2027-01-06T09:00:00Z'), calendar).payoutAt).toBe('2027-01-11T00:00:00.000Z');
    expect(new Date(getNextPayoutSchedule(Date.parse('2027-03-02T09:00:00Z'), calendar).payoutAt).getUTCDay()).toBe(1);
    for (const index of [0, 1, 2, 9]) expect(seasonAt(seasonByIndex(index, calendar).start, calendar).index).toBe(index);
    // The SQL season end caps Season 1 at the launch too.
    expect(seasonEndSqlFor('s.created_at', calendar)).toContain('LEAST(');
  });
});
