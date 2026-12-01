/**
 * Invite-only landing (shared migration 016): since sign-up only LINKS a new
 * account to its pending invitations, an account with no usable business but
 * pending invitations must land on the join step (Accept & join) from the app
 * root — the sign-up confirmation link, the installed app — not on Booking's
 * no-business message. Scripted PostgREST fake per table.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { SIGN_IN_JOIN_ROUTE } from '@/lib/business/routes';
import { resolveLandingHref } from '@/lib/permissions/landing';

interface Result {
  data: unknown;
  error: { message: string } | null;
}

function fakeDb(script: Record<string, Result[]>, user: { id: string; email?: string } | null = { id: 'uid-1', email: 'new@example.com' }) {
  return {
    auth: { getUser: async () => ({ data: { user }, error: null }) },
    from(table: string) {
      const result = script[table]?.shift() ?? { data: [], error: null };
      const builder: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'is', 'order', 'limit']) {
        builder[m] = () => builder;
      }
      builder.then = (resolve: (v: Result) => unknown) => Promise.resolve(result).then(resolve);
      return builder;
    },
  } as unknown as SupabaseClient;
}

const linkedInvite = {
  id: 'm-1',
  business_id: 'biz-1',
  display_name: 'Prakash',
  user_id: 'uid-1', // linked at sign-up by 016 (or at invite time by 004)
  invited_email: 'new@example.com',
  businesses: { name: 'Sharma Palace' },
};

describe('resolveLandingHref, account with no usable business', () => {
  it('goes to the join step when the account has a pending invitation linked to it', async () => {
    const db = fakeDb({
      businesses: [{ data: [{ id: 'biz-1', name: 'Sharma Palace', owner_user_id: 'owner' }], error: null }], // visible, not usable
      business_members: [
        { data: [], error: null }, // active memberships
        { data: [linkedInvite], error: null }, // pending invitations
      ],
    });
    expect(await resolveLandingHref(db)).toBe(SIGN_IN_JOIN_ROUTE);
    expect(SIGN_IN_JOIN_ROUTE).toBe('/sign-in?step=join');
  });

  it('also for an email-matched invitation not linked yet', async () => {
    const db = fakeDb({
      businesses: [{ data: [], error: null }],
      business_members: [
        { data: [], error: null },
        { data: [{ ...linkedInvite, user_id: null, invited_email: 'NEW@example.com' }], error: null },
      ],
    });
    expect(await resolveLandingHref(db)).toBe(SIGN_IN_JOIN_ROUTE);
  });

  it('ignores an invitation that names someone else (an owner can read every pending row of their business)', async () => {
    const db = fakeDb({
      businesses: [{ data: [], error: null }],
      business_members: [
        { data: [], error: null },
        { data: [{ ...linkedInvite, user_id: 'other-uid', invited_email: 'other@example.com' }], error: null },
      ],
    });
    expect(await resolveLandingHref(db)).toBe('/booking');
  });

  it('keeps Booking when there is no invitation', async () => {
    const db = fakeDb({ businesses: [{ data: [], error: null }], business_members: [{ data: [], error: null }] });
    expect(await resolveLandingHref(db)).toBe('/booking');
  });

  it('keeps Booking when the business lookup fails (never guesses)', async () => {
    const db = fakeDb({
      businesses: [{ data: null, error: { message: 'Failed to fetch' } }],
      business_members: [{ data: [], error: null }, { data: [linkedInvite], error: null }],
    });
    expect(await resolveLandingHref(db)).toBe('/booking');
  });

  it('keeps Booking when the invitations read fails', async () => {
    const db = fakeDb({
      businesses: [{ data: [], error: null }],
      business_members: [{ data: [], error: null }, { data: null, error: { message: 'Failed to fetch' } }],
    });
    expect(await resolveLandingHref(db)).toBe('/booking');
  });

  it('a usable business wins over invitations (the switcher and the sign-in step offer them)', async () => {
    const db = fakeDb({
      businesses: [{ data: [{ id: 'biz-own', name: 'My Hall', owner_user_id: 'uid-1' }], error: null }],
      business_members: [{ data: [], error: null }, { data: [linkedInvite], error: null }],
    });
    expect(await resolveLandingHref(db)).toBe('/booking');
  });

  it('signed out: Booking (route protection sends to sign-in)', async () => {
    expect(await resolveLandingHref(fakeDb({}, null))).toBe('/booking');
  });
});
