/**
 * Invites can be the generated code (PICO-1A2B3C4D5E, every referrer has one for good) or, once someone has a public
 * profile, their username (alice or @alice). Both point to the same referral account, so links shared with the
 * code keep working after a username is set, and everyone already invited stays credited.
 */
export const INVITE_CODE = /^PICO-[A-F0-9]{10}$/;

/** Same shape as a profile handle: 3–20 of a–z, 0–9 and _, with at least one letter (see server/profiles.ts). */
const HANDLE = /^[a-z0-9_]{3,20}$/;

/** The invite in a link or typed by hand, normalised: the code upper-cased, or the username lower-cased without @. */
export function normalizeInvite(raw: unknown): string | null {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  if (INVITE_CODE.test(value.toUpperCase())) return value.toUpperCase();
  const handle = value.replace(/^@/, '').toLowerCase();
  return HANDLE.test(handle) && /[a-z]/.test(handle) ? handle : null;
}

export const isInviteCode = (value: string) => INVITE_CODE.test(value);

/** The value to put in ?ref= for a referrer: their username when they have one, else their code. */
export function inviteParam(profile: { referralId?: unknown; handle?: unknown } | null | undefined): string | null {
  const handle = typeof profile?.handle === 'string' ? normalizeInvite(profile.handle) : null;
  if (handle && !isInviteCode(handle)) return handle;
  const id = typeof profile?.referralId === 'string' ? profile.referralId : '';
  return INVITE_CODE.test(id) ? id : null;
}
