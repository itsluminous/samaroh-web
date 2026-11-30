/**
 * Title-bar business switcher (multi-business, Option B): the business name
 * is a button (accessible name `business.switcher.open`) that opens Switch
 * business — every usable business in the resolver's order (owned first,
 * then by name), the current one marked, and Create new business pinned
 * LAST, also when the account has a single business. Picking another
 * business goes through the resolver's setter (cookie + full reload); guest
 * mode's Create goes to sign-in. Data: the guest-mode local client stands in
 * for RLS-visible rows (same approach as active-business-resolution).
 */
import 'fake-indexeddb/auto';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import hi from '../messages/hi.json';
import hiLatn from '../messages/hi-Latn.json';
import AppShell from '@/components/AppShell';
import { SWITCHED_FLAG } from '@/components/business/BusinessSwitcher';
import { BusinessProvider, useActiveBusiness } from '@/lib/business/BusinessProvider';
import { setActiveBusiness } from '@/lib/business/activeBusiness';
import { GUEST_USER_ID } from '@/lib/guest/guest';
import { guestDb } from '@/lib/guest/localDb';

const pushMock = jest.fn();
jest.mock('next/navigation', () => ({
  usePathname: () => '/en/booking',
  useRouter: () => ({
    push: pushMock,
    replace: jest.fn(),
    refresh: jest.fn(),
    prefetch: jest.fn(),
    back: jest.fn(),
    forward: jest.fn(),
  }),
  useParams: () => ({ locale: 'en' }),
  useSearchParams: () => new URLSearchParams(),
  redirect: jest.fn(),
}));

jest.mock('@/lib/supabase/client', () => {
  const actual = jest.requireActual('@/lib/guest/localClient');
  return { createClient: () => actual.createLocalClient(), createRemoteClient: () => null };
});

// The real setter does a full page reload (not available in jsdom).
jest.mock('@/lib/business/activeBusiness', () => ({
  ...jest.requireActual('@/lib/business/activeBusiness'),
  setActiveBusiness: jest.fn(),
}));
const setActiveMock = setActiveBusiness as jest.Mock;

const ME = GUEST_USER_ID;
const CATALOGS = { en, hi, 'hi-Latn': hiLatn } as const;
type Locale = keyof typeof CATALOGS;

function business(id: string, name: string, owner: string) {
  return {
    id,
    name,
    business_type: 'Marriage Hall',
    address: null,
    owner_name: 'Ramesh',
    logo_path: null,
    invoice_prefix: 'INV',
    invoice_counter: 0,
    owner_user_id: owner,
    created_at: '2026-01-01T00:00:00Z',
    deleted_at: null,
  };
}

function member(businessId: string, status: 'active' | 'invited', permissions: Record<string, unknown> = {}) {
  return {
    id: `m-${businessId}`,
    business_id: businessId,
    invited_email: 'me@example.com',
    user_id: ME,
    display_name: 'Me',
    is_owner: false,
    status,
    permissions,
    created_at: '2026-01-01T00:00:00Z',
    deleted_at: null,
  };
}

/** Three usable businesses (two owned, one membership) plus a pending invite that must not show. */
async function seedThree() {
  await guestDb.businesses.bulkAdd([
    business('biz-royal', 'Royal Banquet & Lawns', 'another-owner'),
    business('biz-shree', 'Shree Ganesh Marriage Hall', ME),
    business('biz-krishna', 'Krishna Vatika', ME),
    business('biz-invited', 'Aaa Invited Hall', 'another-owner'),
  ]);
  await guestDb.business_members.bulkAdd([member('biz-royal', 'active'), member('biz-invited', 'invited')]);
}

function setCookie(name: string, value: string | null) {
  document.cookie = value === null ? `${name}=; Max-Age=0; Path=/` : `${name}=${value}; Path=/`;
}

function renderShell(locale: Locale = 'en') {
  return render(
    <NextIntlClientProvider locale={locale} messages={CATALOGS[locale]}>
      <BusinessProvider>
        <AppShell>{null}</AppShell>
      </BusinessProvider>
    </NextIntlClientProvider>,
  );
}

function openName(locale: Locale, business: string) {
  return CATALOGS[locale].business.switcher.open.replace('{business}', business);
}

async function openSwitcher(locale: Locale, current: string) {
  const button = await screen.findByRole('button', { name: openName(locale, current) });
  fireEvent.click(button);
  return screen.findByRole('dialog', { name: CATALOGS[locale].business.switcher.title });
}

/** Business rows (name order) and whether Create new business is the LAST row. */
function readDialog(dialog: HTMLElement, locale: Locale) {
  const list = within(dialog).getByTestId('business-list');
  const rows = within(list).getAllByRole('button');
  const create = within(dialog).getByRole('button', { name: CATALOGS[locale].business.switcher.create });
  const all = within(dialog).getAllByRole('button').filter((b) => b !== within(dialog).getByRole('button', { name: CATALOGS[locale].common.action.close }));
  return { rows, create, createIsLast: all[all.length - 1] === create && !list.contains(create) };
}

beforeEach(async () => {
  pushMock.mockReset();
  setActiveMock.mockReset();
  setCookie('samaroh_business', null);
  setCookie('samaroh_guest', null);
  window.sessionStorage.clear();
  await Promise.all([guestDb.businesses.clear(), guestDb.business_members.clear()]);
});

describe('business switcher — 3 businesses', () => {
  for (const locale of ['en', 'hi', 'hi-Latn'] as const) {
    it(`lists usable businesses owned first then by name, current marked, Create last (${locale})`, async () => {
      await seedThree();
      renderShell(locale);
      // No cookie: the default (first owned by name) is current.
      const dialog = await openSwitcher(locale, 'Krishna Vatika');
      const { rows, createIsLast } = readDialog(dialog, locale);
      expect(rows.map((r) => r.textContent)).toEqual([
        expect.stringContaining('Krishna Vatika'),
        expect.stringContaining('Shree Ganesh Marriage Hall'),
        expect.stringContaining('Royal Banquet & Lawns'),
      ]);
      expect(within(dialog).queryByText('Aaa Invited Hall')).not.toBeInTheDocument();
      expect(createIsLast).toBe(true);

      const c = CATALOGS[locale];
      const owner = c.menu.members.owner_badge;
      expect(rows[0]).toHaveAttribute('aria-current', 'true');
      expect(rows[0]).toHaveTextContent(c.business.switcher.role_current.replace('{role}', owner));
      expect(rows[1]).not.toHaveAttribute('aria-current');
      expect(rows[1]).toHaveTextContent(owner);
      expect(rows[2]).toHaveTextContent(c.business.role.member);
    });
  }

  it('the remembered business (cookie) is the one marked current', async () => {
    await seedThree();
    setCookie('samaroh_business', 'biz-royal');
    renderShell();
    const dialog = await openSwitcher('en', 'Royal Banquet & Lawns');
    const current = within(dialog).getAllByRole('button').filter((b) => b.getAttribute('aria-current') === 'true');
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveTextContent('Royal Banquet & Lawns');
  });

  it('picking another business switches through the setter, with a reload to the locale root', async () => {
    await seedThree();
    renderShell();
    const dialog = await openSwitcher('en', 'Krishna Vatika');
    fireEvent.click(within(dialog).getByRole('button', { name: /Royal Banquet & Lawns/ }));
    expect(setActiveMock).toHaveBeenCalledWith('biz-royal', '/en');
    expect(window.sessionStorage.getItem(SWITCHED_FLAG)).toBe('biz-royal');
  });

  it('picking the current business only closes the switcher', async () => {
    await seedThree();
    renderShell();
    const dialog = await openSwitcher('en', 'Krishna Vatika');
    fireEvent.click(within(dialog).getByRole('button', { name: /Krishna Vatika/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(setActiveMock).not.toHaveBeenCalled();
  });

  it('staying on the current business re-points the device memory if another tab moved it', async () => {
    await seedThree();
    renderShell();
    const dialog = await openSwitcher('en', 'Krishna Vatika');
    setCookie('samaroh_business', 'biz-royal'); // another tab switched meanwhile
    fireEvent.click(within(dialog).getByRole('button', { name: /Krishna Vatika/ }));
    expect(setActiveMock).not.toHaveBeenCalled();
    expect(document.cookie).toContain('samaroh_business=biz-krishna');
  });

  it('after the reload a switch caused, confirms it once', async () => {
    await seedThree();
    setCookie('samaroh_business', 'biz-royal');
    window.sessionStorage.setItem(SWITCHED_FLAG, 'biz-royal');
    renderShell();
    expect(await screen.findByText(en.business.switcher.switched.replace('{business}', 'Royal Banquet & Lawns'))).toBeInTheDocument();
    expect(window.sessionStorage.getItem(SWITCHED_FLAG)).toBeNull();
  });
});

describe('business switcher — 1 business', () => {
  it('shows the business plus Create new business (always last)', async () => {
    await guestDb.businesses.add(business('biz-only', 'Sharma Palace', ME));
    renderShell();
    const dialog = await openSwitcher('en', 'Sharma Palace');
    const { rows, createIsLast } = readDialog(dialog, 'en');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveAttribute('aria-current', 'true');
    expect(createIsLast).toBe(true);
  });

  it('Create new business opens the create page for an account', async () => {
    await guestDb.businesses.add(business('biz-only', 'Sharma Palace', ME));
    renderShell();
    const dialog = await openSwitcher('en', 'Sharma Palace');
    fireEvent.click(within(dialog).getByRole('button', { name: en.business.switcher.create }));
    expect(pushMock).toHaveBeenCalledWith('/en/business/new');
  });

  it('guest mode: Create new business opens sign-in with the needs-account intent', async () => {
    setCookie('samaroh_guest', '1');
    await guestDb.businesses.add(business('biz-only', 'Sharma Palace', ME));
    renderShell();
    const dialog = await openSwitcher('en', 'Sharma Palace');
    fireEvent.click(within(dialog).getByRole('button', { name: en.business.switcher.create }));
    expect(pushMock).toHaveBeenCalledWith('/en/sign-in?intent=create_business');
  });
});

describe('business switcher — layouts', () => {
  it('is in the title bar on the single-module layout (no rail, no bottom bar)', async () => {
    await guestDb.businesses.add(business('biz-member', 'Booking Only Hall', 'another-owner'));
    await guestDb.business_members.add(member('biz-member', 'active', { booking: { view: true } }));
    renderShell();
    const button = await screen.findByRole('button', { name: openName('en', 'Booking Only Hall') });
    expect(screen.getByRole('banner')).toContainElement(button);
    expect(document.querySelector('.MuiBottomNavigation-root')).toBeNull();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('opens as a bottom drawer on phone widths', async () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes('max-width'),
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    })) as unknown as typeof window.matchMedia;
    try {
      await guestDb.businesses.add(business('biz-only', 'Sharma Palace', ME));
      renderShell();
      const dialog = await openSwitcher('en', 'Sharma Palace');
      expect(dialog.closest('.MuiDrawer-root')).not.toBeNull();
      expect(readDialog(dialog, 'en').createIsLast).toBe(true);
    } finally {
      window.matchMedia = original;
    }
  });

  it('no business (signed out / loading): the plain app name, no switcher button', async () => {
    let resolved = false;
    function Probe() {
      resolved = !useActiveBusiness().loading;
      return null;
    }
    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <BusinessProvider>
          <AppShell>
            <Probe />
          </AppShell>
        </BusinessProvider>
      </NextIntlClientProvider>,
    );
    // Wait for the provider's answer (no business), then check the bar.
    await waitFor(() => expect(resolved).toBe(true));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(en.common.app_name);
    expect(screen.queryByTestId('business-switcher-button')).not.toBeInTheDocument();
  });

  it('the phone drawer sits on the modal layer, above the title bar', async () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes('max-width'),
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    })) as unknown as typeof window.matchMedia;
    try {
      await guestDb.businesses.add(business('biz-only', 'Sharma Palace', ME));
      renderShell();
      const dialog = await openSwitcher('en', 'Sharma Palace');
      const root = dialog.closest('.MuiDrawer-root') as HTMLElement;
      expect(window.getComputedStyle(root).zIndex).toBe('1300'); // zIndex.modal (AppBar: drawer + 1 = 1201)
    } finally {
      window.matchMedia = original;
    }
  });
});
