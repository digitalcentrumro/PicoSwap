import { describe, expect, it } from 'vitest';
import { inviteParam, isInviteCode, normalizeInvite } from '../src/lib/invite-code';

describe('invite codes and usernames', () => {
  it('normalises the generated code', () => {
    expect(normalizeInvite('pico-1a2b3c4d5e')).toBe('PICO-1A2B3C4D5E');
    expect(normalizeInvite(' PICO-1A2B3C4D5E ')).toBe('PICO-1A2B3C4D5E');
    expect(isInviteCode('PICO-1A2B3C4D5E')).toBe(true);
  });
  it('accepts a username with or without @', () => {
    expect(normalizeInvite('@Alice_7')).toBe('alice_7');
    expect(normalizeInvite('alice')).toBe('alice');
    expect(isInviteCode('alice')).toBe(false);
  });
  it('rejects anything else', () => {
    expect(normalizeInvite('')).toBeNull();
    expect(normalizeInvite('ab')).toBeNull();
    expect(normalizeInvite('12345')).toBeNull();
    expect(normalizeInvite('has space')).toBeNull();
    expect(normalizeInvite('PICO-XYZ')).toBeNull();
    expect(normalizeInvite(null)).toBeNull();
  });
  it('links use the username when there is one, else the code', () => {
    expect(inviteParam({ referralId: 'PICO-1A2B3C4D5E', handle: 'alice' })).toBe('alice');
    expect(inviteParam({ referralId: 'PICO-1A2B3C4D5E', handle: null })).toBe('PICO-1A2B3C4D5E');
    expect(inviteParam(null)).toBeNull();
  });
});
