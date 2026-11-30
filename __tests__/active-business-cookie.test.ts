/**
 * The `samaroh_business` cookie helpers (src/lib/business/activeBusiness.ts)
 * and the server landing page passing the REQUEST cookie to the resolver.
 */
import 'fake-indexeddb/auto';
import {
  ACTIVE_BUSINESS_COOKIE,
  readActiveBusinessCookie,
  sameOriginPath,
  setActiveBusiness,
} from '@/lib/business/activeBusiness';
import { GUEST_USER_ID } from '@/lib/guest/guest';
import { guestDb } from '@/lib/guest/localDb';
import LocaleIndexPage from '@/app/[locale]/page';
import { redirect } from '@/i18n/navigation';

const mockCookieGet = jest.fn();
jest.mock('next/headers', () => ({ cookies: async () => ({ get: mockCookieGet }) }));
jest.mock('@/lib/supabase/server', () => ({
  createClient: async () => jest.requireActual('@/lib/guest/localClient').createLocalClient(),
}));
jest.mock('@/i18n/navigation', () => ({ redirect: jest.fn() }));

function clearCookie() {
  document.cookie = `${ACTIVE_BUSINESS_COOKIE}=; Max-Age=0; Path=/`;
}

describe('sameOriginPath (setter redirect guard)', () => {
  it.each([
    ['/en/booking?x=1#h', '/en/booking?x=1#h'],
    ['/', '/'],
    ['//evil.example/x', '/'],
    ['/\\evil.example', '/'],
    ['/\t/evil.example', '/'],
    ['/\n/evil.example', '/'],
    ['https://evil.example/', '/'],
    ['javascript:alert(1)', '/'],
  ])('%j → %j', (input, expected) => {
    expect(sameOriginPath(input)).toBe(expected);
  });
});

describe('readActiveBusinessCookie', () => {
  afterEach(clearCookie);

  it('unset → null', () => {
    expect(readActiveBusinessCookie()).toBeNull();
  });

  it('decodes the stored id', () => {
    document.cookie = `${ACTIVE_BUSINESS_COOKIE}=${encodeURIComponent('a b/c')}; Path=/`;
    expect(readActiveBusinessCookie()).toBe('a b/c');
  });

  it('a malformed escape reads as unset', () => {
    document.cookie = `${ACTIVE_BUSINESS_COOKIE}=%E0%A4%A; Path=/`;
    expect(readActiveBusinessCookie()).toBeNull();
  });
});

describe('setActiveBusiness', () => {
  afterEach(clearCookie);

  it('writes the cookie, then fully reloads to a same-origin path', () => {
    const navigate = jest.fn();
    setActiveBusiness('biz-2', '/hi/booking', navigate);
    expect(readActiveBusinessCookie()).toBe('biz-2');
    expect(navigate).toHaveBeenCalledWith('/hi/booking');
  });

  it('refuses an off-origin target', () => {
    const navigate = jest.fn();
    setActiveBusiness('biz-2', '/\\evil.example', navigate);
    expect(navigate).toHaveBeenCalledWith('/');
  });
});

describe('locale root page (server landing)', () => {
  const owned = {
    id: 'biz-owned',
    name: 'My Hall',
    business_type: 'Marriage Hall',
    address: null,
    owner_name: 'Me',
    logo_path: null,
    invoice_prefix: 'INV',
    invoice_counter: 0,
    owner_user_id: GUEST_USER_ID,
    created_at: '2026-06-01T00:00:00Z',
    deleted_at: null,
  };
  beforeEach(async () => {
    await Promise.all([guestDb.businesses.clear(), guestDb.business_members.clear()]);
    await guestDb.businesses.bulkAdd([
      owned,
      { ...owned, id: 'biz-member', name: 'Member Hall', owner_user_id: 'someone-else' },
    ]);
    await guestDb.business_members.add({
      id: 'm1',
      business_id: 'biz-member',
      invited_email: 'me@example.com',
      user_id: GUEST_USER_ID,
      display_name: 'Me',
      is_owner: false,
      status: 'active',
      permissions: { booking: { view: false }, expenses: { view: true } },
      created_at: '2026-01-01T00:00:00Z',
      deleted_at: null,
    });
    (redirect as unknown as jest.Mock).mockClear();
  });

  it('reads samaroh_business from the request and lands in that business', async () => {
    mockCookieGet.mockImplementation((name: string) =>
      name === ACTIVE_BUSINESS_COOKIE ? { value: 'biz-member' } : undefined,
    );
    await LocaleIndexPage({ params: Promise.resolve({ locale: 'en' }) });
    expect(redirect).toHaveBeenCalledWith({ href: '/expenses', locale: 'en' });
  });

  it('without the cookie and with 2+ usable businesses: Choose a business first', async () => {
    // Covers every entry that skips the password form (Google return,
    // confirmation link, installed app start URL, accounts from before the switcher).
    mockCookieGet.mockReturnValue(undefined);
    await LocaleIndexPage({ params: Promise.resolve({ locale: 'en' }) });
    expect(redirect).toHaveBeenCalledWith({ href: '/business/choose', locale: 'en' });
  });

  it('a cookie that is not usable asks too; one usable business never asks', async () => {
    mockCookieGet.mockImplementation((name: string) =>
      name === ACTIVE_BUSINESS_COOKIE ? { value: 'someone-elses-business' } : undefined,
    );
    await LocaleIndexPage({ params: Promise.resolve({ locale: 'en' }) });
    expect(redirect).toHaveBeenLastCalledWith({ href: '/business/choose', locale: 'en' });

    await guestDb.business_members.clear(); // only the owned business is left usable
    await LocaleIndexPage({ params: Promise.resolve({ locale: 'en' }) });
    expect(redirect).toHaveBeenLastCalledWith({ href: '/booking', locale: 'en' });
  });
});
