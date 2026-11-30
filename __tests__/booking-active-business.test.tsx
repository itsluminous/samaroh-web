/**
 * BookingScreen takes its business from the shared BusinessProvider (the same
 * resolution as the AppShell title), so Booking reads and writes the business
 * the title shows. Owner of a newer business + member of an older one: the
 * screen loads the owned business's context.
 */
import 'fake-indexeddb/auto';
import { ThemeProvider } from '@mui/material/styles';
import { render, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import BookingScreen from '@/app/[locale]/(app)/booking/components/BookingScreen';
import * as repo from '@/lib/booking/repo';
import { BusinessProvider } from '@/lib/business/BusinessProvider';
import { GUEST_USER_ID } from '@/lib/guest/guest';
import { guestDb } from '@/lib/guest/localDb';
import theme from '@/theme/theme';

jest.mock('next/navigation', () => ({ usePathname: () => '/en/booking' }));
jest.mock('@/i18n/navigation', () => ({
  Link: ({ children }: { children: unknown }) => children,
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  usePathname: () => '/booking',
}));
jest.mock('@/lib/supabase/client', () => {
  const actual = jest.requireActual('@/lib/guest/localClient');
  return { createClient: () => actual.createLocalClient(), createRemoteClient: () => null };
});
jest.mock('@/lib/booking/repo', () => {
  const actual = jest.requireActual('@/lib/booking/repo');
  return { ...actual, fetchBusinessContext: jest.fn(actual.fetchBusinessContext) };
});

function business(id: string, name: string, owner: string, createdAt: string) {
  return {
    id,
    name,
    business_type: 'Marriage Hall',
    address: null,
    owner_name: 'Owner',
    logo_path: null,
    invoice_prefix: 'INV',
    invoice_counter: 0,
    owner_user_id: owner,
    created_at: createdAt,
    deleted_at: null,
  };
}

beforeEach(async () => {
  await Promise.all([guestDb.businesses.clear(), guestDb.business_members.clear()]);
});

it('Booking loads the provider business (owned), not the older member business', async () => {
  await guestDb.businesses.bulkAdd([
    business('biz-member', 'Older Hall', 'someone-else', '2026-01-01T00:00:00Z'),
    business('biz-owned', 'My Hall', GUEST_USER_ID, '2026-06-01T00:00:00Z'),
  ]);
  await guestDb.business_members.add({
    id: 'm1',
    business_id: 'biz-member',
    invited_email: 'me@example.com',
    user_id: GUEST_USER_ID,
    display_name: 'Me',
    is_owner: false,
    status: 'active',
    permissions: { booking: { view: true } },
    created_at: '2026-01-01T00:00:00Z',
    deleted_at: null,
  });
  render(
    <ThemeProvider theme={theme}>
      <NextIntlClientProvider locale="en" messages={en}>
        <BusinessProvider>
          <BookingScreen />
        </BusinessProvider>
      </NextIntlClientProvider>
    </ThemeProvider>,
  );
  const spy = repo.fetchBusinessContext as jest.Mock;
  await waitFor(() => expect(spy).toHaveBeenCalled());
  const [, resolved] = spy.mock.calls[0] as [unknown, { userId: string; active: { business: { id: string } } }];
  expect(resolved.userId).toBe(GUEST_USER_ID);
  expect(resolved.active.business.id).toBe('biz-owned');
  await expect(spy.mock.results[0]?.value).resolves.toMatchObject({ business: { id: 'biz-owned' }, isOwner: true });
});
