/**
 * Active-business resolution (multi-business step 2, ADR in docs/decisions.md).
 *
 * Every resolver of "the business this screen works on" — the AppShell title /
 * permissions (`useMembership`), the Expenses and Inventory dialogs
 * (`useBusiness`), Booking (`fetchBusinessContext`) and the server landing
 * redirect (`resolveLandingHref`) — must pick the SAME business, and only from
 * the usable set: businesses the user owns or holds an ACTIVE membership in.
 * A pending invitation makes its business row readable (shared migration 004
 * `businesses_select_invited`), so "visible" is not "usable".
 *
 * The guest-mode local client stands in for RLS-visible rows: it returns every
 * stored row, which is what a user with a pending invite sees from PostgREST.
 */
import 'fake-indexeddb/auto';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { fetchBusinessContext } from '@/lib/booking/repo';
import { BusinessProvider } from '@/lib/business/BusinessProvider';
import { rememberActiveBusiness } from '@/lib/business/activeBusiness';
import { GUEST_USER_ID } from '@/lib/guest/guest';
import { createLocalClient } from '@/lib/guest/localClient';
import { guestDb } from '@/lib/guest/localDb';
import { seedGuestBusiness } from '@/lib/guest/seed';
import { useBusiness } from '@/lib/hooks/useBusiness';
import { resolveLandingHref } from '@/lib/permissions/landing';
import { useMembership } from '@/lib/permissions/useMembership';

let mockPathname = '/en/booking';
jest.mock('next/navigation', () => ({ usePathname: () => mockPathname }));

/** When true, every table read fails like a dropped network (supabase-js returns `{ error }`). */
let mockOffline = false;
jest.mock('@/lib/supabase/client', () => {
  const actual = jest.requireActual('@/lib/guest/localClient');
  const failing = () => {
    const chain: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'is', 'order', 'limit']) {
      chain[m] = () => chain;
    }
    chain['then'] = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: { message: 'Failed to fetch' } });
    return chain;
  };
  const createClient = () => {
    const local = actual.createLocalClient();
    return { ...local, auth: local.auth, from: (t: string) => (mockOffline ? failing() : local.from(t)) };
  };
  return { createClient, createRemoteClient: () => null };
});

const db = createLocalClient();
const ME = GUEST_USER_ID;
const COOKIE = 'samaroh_business';

function business(id: string, name: string, owner: string, createdAt: string) {
  return {
    id,
    name,
    business_type: 'Marriage Hall',
    address: null,
    owner_name: `Owner of ${name}`,
    logo_path: null,
    invoice_prefix: 'INV',
    invoice_counter: 0,
    owner_user_id: owner,
    created_at: createdAt,
    deleted_at: null,
  };
}

function membership(
  businessId: string,
  status: 'invited' | 'active' | 'revoked',
  permissions: Record<string, unknown> = {},
  extra: { userId?: string | null; isOwner?: boolean; id?: string; createdAt?: string } = {},
) {
  return {
    id: extra.id ?? `m-${businessId}`,
    business_id: businessId,
    invited_email: 'me@example.com',
    // An email-matched pending invite has no user id yet (001_schema.sql);
    // migration 004 links some invites to the invitee's id — tests use both.
    user_id: extra.userId !== undefined ? extra.userId : status === 'invited' ? null : ME,
    display_name: 'Me',
    is_owner: extra.isOwner ?? false,
    status,
    permissions,
    created_at: extra.createdAt ?? '2026-01-01T00:00:00Z',
    deleted_at: null,
  };
}

/** Booking hidden, Expenses visible: the landing redirect must go to /expenses for this member. */
const EXPENSES_ONLY = { booking: { view: false }, expenses: { view: true } };

function setCookie(value: string | null) {
  document.cookie = value === null ? `${COOKIE}=; Max-Age=0; Path=/` : `${COOKIE}=${value}; Path=/`;
}

/** What each resolver picked, plus the server landing for the same cookie. */
async function resolveAll(cookie: string | null) {
  setCookie(cookie);
  const m = renderHook(() => useMembership());
  const b = renderHook(() => useBusiness());
  await waitFor(() => expect(m.result.current.loading).toBe(false));
  await waitFor(() => expect(b.result.current.loading).toBe(false));
  const ctx = await fetchBusinessContext(db);
  // The server reads the same cookie from the request (src/app/[locale]/page.tsx).
  const landing = await resolveLandingHref(db, cookie);
  return {
    title: m.result.current.business?.id ?? null,
    titleName: m.result.current.business?.name ?? null,
    isOwner: m.result.current.isOwner,
    writes: b.result.current.businessId,
    booking: ctx?.business.id ?? null,
    landing,
  };
}

beforeEach(async () => {
  mockOffline = false;
  setCookie(null);
  window.sessionStorage.clear(); // per-tab business memory (BusinessProvider)
  await Promise.all([guestDb.businesses.clear(), guestDb.business_members.clear(), guestDb.event_types.clear()]);
});

describe('one active business across every resolver', () => {
  it('owner of a newer business who is a member of an older one: title, writes and Booking agree', async () => {
    await guestDb.businesses.bulkAdd([
      business('biz-member', 'Older Hall', 'someone-else', '2026-01-01T00:00:00Z'),
      business('biz-owned', 'My Hall', ME, '2026-06-01T00:00:00Z'),
    ]);
    await guestDb.business_members.add(membership('biz-member', 'active', EXPENSES_ONLY));

    const r = await resolveAll(null);
    expect(r).toEqual({
      title: 'biz-owned',
      titleName: 'My Hall',
      isOwner: true,
      writes: 'biz-owned',
      booking: 'biz-owned',
      // Two usable businesses and nothing remembered: the root asks first.
      landing: '/business/choose',
    });
  });

  it('a pending invitation never becomes the active business, even when it is the oldest row', async () => {
    await guestDb.businesses.bulkAdd([
      business('biz-invited', 'Invited Hall', 'someone-else', '2025-01-01T00:00:00Z'),
      business('biz-member', 'Member Hall', 'another-owner', '2026-01-01T00:00:00Z'),
    ]);
    await guestDb.business_members.bulkAdd([
      membership('biz-invited', 'invited'),
      membership('biz-member', 'active', EXPENSES_ONLY),
    ]);

    const r = await resolveAll(null);
    expect(r).toEqual({
      title: 'biz-member',
      titleName: 'Member Hall',
      isOwner: false,
      writes: 'biz-member',
      booking: 'biz-member',
      landing: '/expenses',
    });
  });

  it('a pending invitation already linked to the user id (migration 004) is still not usable', async () => {
    await guestDb.businesses.bulkAdd([
      business('biz-invited', 'Aaa Invited Hall', 'someone-else', '2025-01-01T00:00:00Z'),
      business('biz-member', 'Member Hall', 'another-owner', '2026-01-01T00:00:00Z'),
    ]);
    await guestDb.business_members.bulkAdd([
      membership('biz-invited', 'invited', { booking: { view: true } }, { userId: ME }),
      membership('biz-member', 'active', EXPENSES_ONLY),
    ]);

    const r = await resolveAll('biz-invited');
    expect(r.title).toBe('biz-member');
    expect(r.writes).toBe('biz-member');
    expect(r.booking).toBe('biz-member');
    expect(r.landing).toBe('/expenses');
  });

  it('co-owner membership is not "owned": the business the user owns comes first', async () => {
    await guestDb.businesses.bulkAdd([
      business('biz-coowned', 'Alpha Hall', 'someone-else', '2025-01-01T00:00:00Z'),
      business('biz-owned', 'Zebra Hall', ME, '2026-06-01T00:00:00Z'),
    ]);
    await guestDb.business_members.add(membership('biz-coowned', 'active', {}, { isOwner: true }));

    const r = await resolveAll(null);
    expect(r.title).toBe('biz-owned');
    expect(r.writes).toBe('biz-owned');
    expect(r.booking).toBe('biz-owned');
    // The co-owner business is still usable with full rights when chosen.
    const chosen = await resolveAll('biz-coowned');
    expect(chosen.title).toBe('biz-coowned');
    expect(chosen.isOwner).toBe(true);
    expect(chosen.landing).toBe('/booking');
  });

  it('duplicate active rows for one business: the oldest row decides, every time', async () => {
    await guestDb.businesses.add(business('biz-member', 'Member Hall', 'another-owner', '2026-01-01T00:00:00Z'));
    await guestDb.business_members.bulkAdd([
      membership('biz-member', 'active', { booking: { view: true } }, { id: 'm-new', createdAt: '2026-05-01T00:00:00Z' }),
      membership('biz-member', 'active', EXPENSES_ONLY, { id: 'm-old', createdAt: '2026-02-01T00:00:00Z' }),
    ]);
    const r = await resolveAll(null);
    expect(r.title).toBe('biz-member');
    expect(r.landing).toBe('/expenses');
  });

  it('a linked pending row never grants permissions next to the active row (Booking, Expenses)', async () => {
    await guestDb.businesses.add(business('biz-member', 'Member Hall', 'another-owner', '2026-01-01T00:00:00Z'));
    await guestDb.business_members.bulkAdd([
      membership('biz-member', 'active', {}, { id: 'm-active' }),
      membership(
        'biz-member',
        'invited',
        { booking: { view: true, create: true }, expenses: { view: true, create: true } },
        { id: 'm-pending', userId: ME, createdAt: '2025-01-01T00:00:00Z' },
      ),
    ]);
    const ctx = await fetchBusinessContext(db);
    expect(ctx?.business.id).toBe('biz-member');
    expect(ctx?.permissions.view).toBe(false);
    expect(ctx?.permissions.create).toBe(false);
    expect(ctx?.expensePermissions.create).toBe(false);
    const m = renderHook(() => useMembership());
    await waitFor(() => expect(m.result.current.loading).toBe(false));
    expect(m.result.current.permissions.booking.view).toBe(false);
  });

  it('only a pending invitation: no business is active anywhere', async () => {
    await guestDb.businesses.add(business('biz-invited', 'Invited Hall', 'someone-else', '2025-01-01T00:00:00Z'));
    await guestDb.business_members.add(membership('biz-invited', 'invited'));

    const r = await resolveAll(null);
    expect(r.title).toBeNull();
    expect(r.writes).toBeNull();
    expect(r.booking).toBeNull();
    expect(r.landing).toBe('/booking');
  });
});

describe('the samaroh_business cookie', () => {
  beforeEach(async () => {
    await guestDb.businesses.bulkAdd([
      business('biz-invited', 'Invited Hall', 'someone-else', '2025-01-01T00:00:00Z'),
      business('biz-revoked', 'Revoked Hall', 'someone-else', '2025-02-01T00:00:00Z'),
      business('biz-member', 'Member Hall', 'another-owner', '2026-01-01T00:00:00Z'),
      business('biz-owned', 'My Hall', ME, '2026-06-01T00:00:00Z'),
    ]);
    await guestDb.business_members.bulkAdd([
      membership('biz-invited', 'invited'),
      membership('biz-revoked', 'revoked'),
      membership('biz-member', 'active', EXPENSES_ONLY),
    ]);
  });

  it('valid: names a usable (member) business, which every resolver honours', async () => {
    const r = await resolveAll('biz-member');
    expect(r).toEqual({
      title: 'biz-member',
      titleName: 'Member Hall',
      isOwner: false,
      writes: 'biz-member',
      booking: 'biz-member',
      landing: '/expenses',
    });
  });

  it.each([
    ['a pending invitation (visible, not usable)', 'biz-invited'],
    ['a revoked membership', 'biz-revoked'],
    ['an unknown id', 'not-a-business'],
  ])('stale or tampered: naming %s falls back to the default (owned first)', async (_label, cookie) => {
    const r = await resolveAll(cookie);
    expect(r).toEqual({
      title: 'biz-owned',
      titleName: 'My Hall',
      isOwner: true,
      writes: 'biz-owned',
      booking: 'biz-owned',
      // The cookie is not a usable choice and there are two usable
      // businesses: the server root sends to Choose a business.
      landing: '/business/choose',
    });
  });

  it('no cookie: owned businesses first, then by name', async () => {
    await guestDb.businesses.add(business('biz-owned-a', 'Aangan Hall', ME, '2026-09-01T00:00:00Z'));
    const r = await resolveAll(null);
    expect(r.title).toBe('biz-owned-a');
    expect(r.writes).toBe('biz-owned-a');
    expect(r.booking).toBe('biz-owned-a');
  });
});

describe('inside the (app) BusinessProvider', () => {
  it('title and writes come from one shared resolution', async () => {
    await guestDb.businesses.bulkAdd([
      business('biz-member', 'Older Hall', 'someone-else', '2026-01-01T00:00:00Z'),
      business('biz-owned', 'My Hall', ME, '2026-06-01T00:00:00Z'),
    ]);
    await guestDb.business_members.add(membership('biz-member', 'active', EXPENSES_ONLY));
    const wrapper = ({ children }: { children: ReactNode }) => <BusinessProvider>{children}</BusinessProvider>;
    const both = renderHook(() => ({ m: useMembership(), b: useBusiness() }), { wrapper });
    await waitFor(() => expect(both.result.current.m.loading).toBe(false));
    expect(both.result.current.m.business?.id).toBe('biz-owned');
    expect(both.result.current.b.businessId).toBe('biz-owned');
    expect(both.result.current.b.businessName).toBe('My Hall');
  });
});

describe('guest mode', () => {
  it('the seeded on-device business is active everywhere, whatever the cookie says', async () => {
    await seedGuestBusiness(
      { name: 'Guest Hall', businessType: 'Marriage Hall', address: null, ownerName: 'Me' },
      (key) => key,
    );
    const r = await resolveAll('some-account-business');
    expect(r.title).not.toBeNull();
    expect(r.title).toBe(r.writes);
    expect(r.booking).toBe(r.writes);
    expect(r.isOwner).toBe(true);
    expect(r.landing).toBe('/booking');
  });
});

describe('BusinessProvider re-resolution', () => {
  it('a revoked membership is picked up on the next route change, without a loading flash', async () => {
    await guestDb.businesses.bulkAdd([
      business('biz-member', 'Member Hall', 'another-owner', '2026-01-01T00:00:00Z'),
      business('biz-owned', 'My Hall', ME, '2026-06-01T00:00:00Z'),
    ]);
    await guestDb.business_members.add(membership('biz-member', 'active', EXPENSES_ONLY));
    setCookie('biz-member');
    mockPathname = '/en/expenses';
    const wrapper = ({ children }: { children: ReactNode }) => <BusinessProvider>{children}</BusinessProvider>;
    const loadingSeen: boolean[] = [];
    const h = renderHook(
      () => {
        const m = useMembership();
        loadingSeen.push(m.loading);
        return m;
      },
      { wrapper },
    );
    await waitFor(() => expect(h.result.current.business?.id).toBe('biz-member'));
    const settledAt = loadingSeen.length;

    await guestDb.business_members.update('m-biz-member', { status: 'revoked' });
    mockPathname = '/en/inventory';
    h.rerender();
    await waitFor(() => expect(h.result.current.business?.id).toBe('biz-owned'));
    expect(loadingSeen.slice(settledAt)).not.toContain(true);
  });
});

describe('BusinessProvider keeps the session stable', () => {
  const wrapper = ({ children }: { children: ReactNode }) => <BusinessProvider>{children}</BusinessProvider>;

  it('a failed re-resolution (offline) keeps the last good answer', async () => {
    await guestDb.businesses.add(business('biz-owned', 'My Hall', ME, '2026-06-01T00:00:00Z'));
    mockPathname = '/en/booking';
    const h = renderHook(() => ({ m: useMembership(), b: useBusiness() }), { wrapper });
    await waitFor(() => expect(h.result.current.m.business?.id).toBe('biz-owned'));

    mockOffline = true;
    mockPathname = '/en/expenses';
    h.rerender();
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(h.result.current.m.business?.name).toBe('My Hall');
    expect(h.result.current.m.isOwner).toBe(true);
    expect(h.result.current.m.error).toBeNull();
    expect(h.result.current.b.businessId).toBe('biz-owned');
  });

  it('a switch made in another tab (cookie rewritten) does not change this tab, also across a remount', async () => {
    await guestDb.businesses.bulkAdd([
      business('biz-alpha', 'Alpha Hall', ME, '2026-01-01T00:00:00Z'),
      business('biz-beta', 'Beta Hall', ME, '2026-02-01T00:00:00Z'),
    ]);
    setCookie('biz-alpha');
    mockPathname = '/en/booking';
    const h = renderHook(() => ({ m: useMembership(), b: useBusiness() }), { wrapper });
    await waitFor(() => expect(h.result.current.m.business?.id).toBe('biz-alpha'));

    // The switcher in another tab writes the shared cookie (and reloads THAT tab).
    setCookie('biz-beta');
    // A rename makes the re-resolution observable: once it shows, the
    // resolver has run with the new cookie, and the tab must still be on Alpha.
    await guestDb.businesses.update('biz-alpha', { name: 'Alpha Hall (renamed)' });
    mockPathname = '/en/expenses';
    h.rerender();
    await waitFor(() => expect(h.result.current.m.business?.name).toBe('Alpha Hall (renamed)'));
    expect(h.result.current.m.business?.id).toBe('biz-alpha');
    expect(h.result.current.b.businessId).toBe('biz-alpha');

    // A remount of the (app) layout (locale change, back from /business/new)
    // keeps the tab's business too (per-tab memory).
    h.unmount();
    const remounted = renderHook(() => useMembership(), { wrapper });
    await waitFor(() => expect(remounted.result.current.loading).toBe(false));
    expect(remounted.result.current.business?.id).toBe('biz-alpha');
    remounted.unmount();

    // The switcher's own switch (remember + full reload) moves this tab.
    rememberActiveBusiness('biz-beta');
    const reloaded = renderHook(() => useMembership(), { wrapper });
    await waitFor(() => expect(reloaded.result.current.business?.id).toBe('biz-beta'));
  });

  it('renaming the active business does not switch to another one mid-session', async () => {
    await guestDb.businesses.bulkAdd([
      business('biz-alpha', 'Alpha Hall', ME, '2026-01-01T00:00:00Z'),
      business('biz-beta', 'Beta Hall', ME, '2026-02-01T00:00:00Z'),
    ]);
    mockPathname = '/en/menu/settings';
    const h = renderHook(() => useMembership(), { wrapper });
    await waitFor(() => expect(h.result.current.business?.id).toBe('biz-alpha'));

    await guestDb.businesses.update('biz-alpha', { name: 'Zeta Hall' });
    act(() => h.result.current.refresh());
    await waitFor(() => expect(h.result.current.business?.name).toBe('Zeta Hall'));
    expect(h.result.current.business?.id).toBe('biz-alpha');
  });
});
