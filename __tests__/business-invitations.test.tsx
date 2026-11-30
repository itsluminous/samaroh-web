/**
 * Pending invitations for an account that already has a business (owner
 * decision 2026-12-01, "show pending invitations at sign in as well as in
 * switcher"): the business switcher and Choose a business list them under
 * Invitations, between the businesses and Create new business (still last);
 * Accept & join activates the invitee's own row and opens that business.
 * Guest mode never asks for invitations. The data module
 * (`src/lib/business/invitations.ts`) is mocked here and tested at the end
 * against a scripted client.
 */
import 'fake-indexeddb/auto';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import hi from '../messages/hi.json';
import hiLatn from '../messages/hi-Latn.json';
import AppShell from '@/components/AppShell';
import ChooseBusinessScreen from '@/components/business/ChooseBusinessScreen';
import { BusinessProvider } from '@/lib/business/BusinessProvider';
import { setActiveBusiness } from '@/lib/business/activeBusiness';
import { acceptInvite, fetchPendingInvites, type PendingInvite } from '@/lib/business/invitations';
import { GUEST_USER_ID } from '@/lib/guest/guest';
import { guestDb } from '@/lib/guest/localDb';

jest.mock('next/navigation', () => ({
  usePathname: () => '/en/booking',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), refresh: jest.fn(), prefetch: jest.fn(), back: jest.fn(), forward: jest.fn() }),
  useParams: () => ({ locale: 'en' }),
  useSearchParams: () => new URLSearchParams(),
  redirect: jest.fn(),
}));
jest.mock('@/lib/supabase/client', () => {
  const actual = jest.requireActual('@/lib/guest/localClient');
  return { createClient: () => actual.createLocalClient(), createRemoteClient: () => null };
});
jest.mock('@/lib/business/activeBusiness', () => ({
  ...jest.requireActual('@/lib/business/activeBusiness'),
  setActiveBusiness: jest.fn(),
}));
jest.mock('@/lib/business/invitations', () => ({
  ...jest.requireActual('@/lib/business/invitations'),
  fetchPendingInvites: jest.fn(),
  acceptInvite: jest.fn(),
}));
const setActiveMock = setActiveBusiness as jest.Mock;
const fetchMock = fetchPendingInvites as jest.Mock;
const acceptMock = acceptInvite as jest.Mock;

const CATALOGS = { en, hi, 'hi-Latn': hiLatn } as const;
type Locale = keyof typeof CATALOGS;

const INVITE: PendingInvite = {
  id: 'm-invited',
  business_id: 'biz-mangalam',
  display_name: 'Ravi',
  businessName: 'Mangalam Garden',
};

async function seedOne() {
  await guestDb.businesses.add({
    id: 'biz-only',
    name: 'Sharma Palace',
    business_type: 'Marriage Hall',
    address: null,
    owner_name: 'Ramesh',
    logo_path: null,
    invoice_prefix: 'INV',
    invoice_counter: 0,
    owner_user_id: GUEST_USER_ID,
    created_at: '2026-01-01T00:00:00Z',
    deleted_at: null,
  });
}

function withIntl(node: React.ReactNode, locale: Locale = 'en') {
  return render(
    <NextIntlClientProvider locale={locale} messages={CATALOGS[locale]}>
      {node}
    </NextIntlClientProvider>,
  );
}

async function openSwitcher(locale: Locale = 'en') {
  const name = CATALOGS[locale].business.switcher.open.replace('{business}', 'Sharma Palace');
  fireEvent.click(await screen.findByRole('button', { name }));
  return screen.findByRole('dialog', { name: CATALOGS[locale].business.switcher.title });
}

beforeEach(async () => {
  setActiveMock.mockReset();
  fetchMock.mockReset();
  acceptMock.mockReset();
  fetchMock.mockResolvedValue([INVITE]);
  document.cookie = 'samaroh_guest=; Max-Age=0; Path=/';
  document.cookie = 'samaroh_business=; Max-Age=0; Path=/';
  window.sessionStorage.clear();
  await Promise.all([guestDb.businesses.clear(), guestDb.business_members.clear()]);
});

describe('switcher: pending invitations', () => {
  for (const locale of ['en', 'hi', 'hi-Latn'] as const) {
    it(`lists them under Invitations, after the businesses, with Create still last (${locale})`, async () => {
      await seedOne();
      withIntl(
        <BusinessProvider>
          <AppShell>{null}</AppShell>
        </BusinessProvider>,
        locale,
      );
      const dialog = await openSwitcher(locale);
      const c = CATALOGS[locale];
      const section = await within(dialog).findByTestId('invitation-list');
      expect(within(section).getByText(c.business.invites.title)).toBeInTheDocument();
      expect(within(section).getByText('Mangalam Garden')).toBeInTheDocument();
      expect(within(section).getByText(c.onboarding.join.invited_as.replace('{name}', 'Ravi'))).toBeInTheDocument();

      const list = within(dialog).getByTestId('business-list');
      expect(list.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      const buttons = within(dialog).getAllByRole('button');
      expect(buttons[buttons.length - 1]).toHaveAccessibleName(c.business.switcher.create);
    });
  }

  it('Accept & join activates the invitation and opens that business', async () => {
    acceptMock.mockResolvedValue(true);
    await seedOne();
    withIntl(
      <BusinessProvider>
        <AppShell>{null}</AppShell>
      </BusinessProvider>,
    );
    const dialog = await openSwitcher();
    fireEvent.click(await within(dialog).findByRole('button', { name: en.onboarding.join.accept }));
    await waitFor(() => expect(setActiveMock).toHaveBeenCalledWith('biz-mangalam', '/en'));
    expect(acceptMock).toHaveBeenCalledWith(expect.anything(), INVITE, GUEST_USER_ID);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ userId: GUEST_USER_ID, usableBusinessIds: ['biz-only'] }),
    );
  });

  it('while an invitation is being accepted, the businesses and Create are disabled', async () => {
    acceptMock.mockReturnValue(new Promise(() => undefined)); // never settles
    await seedOne();
    withIntl(
      <BusinessProvider>
        <AppShell>{null}</AppShell>
      </BusinessProvider>,
    );
    const dialog = await openSwitcher();
    fireEvent.click(await within(dialog).findByRole('button', { name: en.onboarding.join.accept }));
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: en.business.switcher.create })).toHaveAttribute('aria-disabled', 'true'),
    );
    expect(within(within(dialog).getByTestId('business-list')).getByRole('button')).toHaveAttribute('aria-disabled', 'true');
  });

  it('a failed accept stays in the switcher with the error on that row, and does not switch', async () => {
    acceptMock.mockResolvedValue(false);
    await seedOne();
    withIntl(
      <BusinessProvider>
        <AppShell>{null}</AppShell>
      </BusinessProvider>,
    );
    const dialog = await openSwitcher();
    fireEvent.click(await within(dialog).findByRole('button', { name: en.onboarding.join.accept }));
    expect(await within(dialog).findByText(en.onboarding.join.accept_failed)).toBeInTheDocument();
    expect(setActiveMock).not.toHaveBeenCalled();
    // The list is re-read (it may have been withdrawn or accepted elsewhere),
    // and the still-pending row keeps its error afterwards.
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 30));
    expect(within(dialog).getByText(en.onboarding.join.accept_failed)).toBeInTheDocument();
  });

  it('no invitations: no Invitations section', async () => {
    fetchMock.mockResolvedValue([]);
    await seedOne();
    withIntl(
      <BusinessProvider>
        <AppShell>{null}</AppShell>
      </BusinessProvider>,
    );
    const dialog = await openSwitcher();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(within(dialog).queryByTestId('invitation-list')).not.toBeInTheDocument();
  });

  it('guest mode never asks for invitations', async () => {
    document.cookie = 'samaroh_guest=1; Path=/';
    await seedOne();
    withIntl(
      <BusinessProvider>
        <AppShell>{null}</AppShell>
      </BusinessProvider>,
    );
    const dialog = await openSwitcher();
    expect(within(dialog).queryByTestId('invitation-list')).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Choose a business: pending invitations', () => {
  it('lists them after the businesses, Create last; accepting opens that business', async () => {
    acceptMock.mockResolvedValue(true);
    await seedOne();
    withIntl(<ChooseBusinessScreen />);
    const section = await screen.findByTestId('invitation-list');
    const buttons = screen.getAllByRole('button');
    expect(buttons[buttons.length - 1]).toHaveAccessibleName(en.business.switcher.create);
    fireEvent.click(within(section).getByRole('button', { name: en.onboarding.join.accept }));
    await waitFor(() => expect(setActiveMock).toHaveBeenCalledWith('biz-mangalam', '/en'));
  });
});

describe('invitations data module', () => {
  const actual = jest.requireActual('@/lib/business/invitations') as typeof import('@/lib/business/invitations');

  function client(results: Array<{ data: unknown; error: unknown }>) {
    const calls: string[] = [];
    return {
      calls,
      from: () => {
        const r = results.shift() ?? { data: null, error: null };
        const b: Record<string, unknown> = {};
        for (const m of ['select', 'eq', 'is', 'update']) {
          b[m] = (...args: unknown[]) => {
            calls.push(`${m}(${JSON.stringify(args)})`);
            return b;
          };
        }
        b.maybeSingle = async () => ({ data: (r.data as unknown[] | null)?.[0] ?? null, error: r.error });
        b.then = (resolve: (v: unknown) => unknown) => Promise.resolve(r).then(resolve);
        return b;
      },
    };
  }

  const row = (over: Record<string, unknown>) => ({
    id: 'm1',
    business_id: 'b1',
    display_name: 'Ravi',
    user_id: null,
    invited_email: 'ravi@example.com',
    businesses: { name: 'Mangalam Garden' },
    ...over,
  });

  it("fetchPendingInvites: the caller's own pending rows only (by user id, or unlinked by email)", async () => {
    const c = client([
      {
        data: [
          row({ id: 'by-email', invited_email: 'Ravi@Example.com' }),
          // Stored with a stray space: 004 compares without trimming, so it could not be accepted.
          row({ id: 'untrimmed', invited_email: 'ravi@example.com ', business_id: 'b5' }),
          row({ id: 'by-id', user_id: 'u-ravi', invited_email: 'old@example.com', business_id: 'b2' }),
          // An OWNER can read every pending row of their own business (002 RLS):
          row({ id: 'someone-else', invited_email: 'sita@example.com', business_id: 'b3' }),
          row({ id: 'linked-to-other', user_id: 'u-sita', invited_email: 'ravi@example.com', business_id: 'b4' }),
        ],
        error: null,
      },
    ]);
    const list = await actual.fetchPendingInvites(c as never, { userId: 'u-ravi', email: 'ravi@example.com' });
    expect(list.map((i) => i.id)).toEqual(['by-email', 'by-id']);
    expect(list[0]).toEqual({ id: 'by-email', business_id: 'b1', display_name: 'Ravi', businessName: 'Mangalam Garden' });
    expect(c.calls).toContain('eq(["status","invited"])');
    expect(c.calls).toContain('eq(["is_owner",false])');
  });

  it('fetchPendingInvites: never offers a business the account already uses; no email matches nothing unlinked', async () => {
    const rows = () => [{ data: [row({}), row({ id: 'm2', business_id: 'b2', user_id: 'u-ravi' })], error: null }];
    expect(
      (await actual.fetchPendingInvites(client(rows()) as never, { userId: 'u-ravi', email: 'ravi@example.com', usableBusinessIds: ['b1'] })).map((i) => i.id),
    ).toEqual(['m2']);
    expect((await actual.fetchPendingInvites(client(rows()) as never, { userId: 'u-ravi', email: '' })).map((i) => i.id)).toEqual(['m2']);
    expect(
      await actual.fetchPendingInvites(client([{ data: null, error: { message: 'x' } }]) as never, { userId: 'u', email: 'e' }),
    ).toEqual([]);
  });

  it('acceptInvite: true only for a confirmed activation of the caller', async () => {
    expect(await actual.acceptInvite(client([{ data: [{ id: 'm1' }], error: null }]) as never, INVITE, 'u1')).toBe(true);
    // Update matched nothing, but the row is already active for this user (auto-activation race).
    expect(
      await actual.acceptInvite(
        client([{ data: [], error: null }, { data: [{ id: 'm1', status: 'active', user_id: 'u1' }], error: null }]) as never,
        INVITE,
        'u1',
      ),
    ).toBe(true);
    expect(
      await actual.acceptInvite(
        client([{ data: [], error: null }, { data: [{ id: 'm1', status: 'invited', user_id: null }], error: null }]) as never,
        INVITE,
        'u1',
      ),
    ).toBe(false);
  });
});
