/**
 * The two multi-business pages outside the app shell (Option B):
 *  - Choose a business (`/business/choose`, first sign-in with 2+ usable
 *    businesses): the same list as the switcher as a full page, nothing
 *    marked current, Create new business last; picking one goes through the
 *    resolver's setter (cookie + full reload).
 *  - Create new business (`/business/new`): the extracted create form; on
 *    success the new business becomes the remembered one (setter, reload).
 *    Guest mode gets the needs-account notice and a way to sign in.
 */
import 'fake-indexeddb/auto';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import ChooseBusinessScreen from '@/components/business/ChooseBusinessScreen';
import CreateBusinessScreen from '@/components/business/CreateBusinessScreen';
import { setActiveBusiness } from '@/lib/business/activeBusiness';
import { GUEST_USER_ID } from '@/lib/guest/guest';
import { guestDb } from '@/lib/guest/localDb';
import { createRemoteClient } from '@/lib/supabase/client';

const pushMock = jest.fn();
const replaceMock = jest.fn();
jest.mock('next/navigation', () => ({
  usePathname: () => '/en/business/choose',
  useRouter: () => ({
    push: pushMock,
    replace: replaceMock,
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
  return { createClient: () => actual.createLocalClient(), createRemoteClient: jest.fn(() => null) };
});
const mockedCreateRemoteClient = createRemoteClient as jest.Mock;

jest.mock('@/lib/business/activeBusiness', () => ({
  ...jest.requireActual('@/lib/business/activeBusiness'),
  setActiveBusiness: jest.fn(),
}));
const setActiveMock = setActiveBusiness as jest.Mock;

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

function renderWithIntl(node: React.ReactNode) {
  return render(
    <NextIntlClientProvider locale="en" messages={en}>
      {node}
    </NextIntlClientProvider>,
  );
}

beforeEach(async () => {
  pushMock.mockReset();
  replaceMock.mockReset();
  setActiveMock.mockReset();
  mockedCreateRemoteClient.mockReset();
  mockedCreateRemoteClient.mockReturnValue(null);
  document.cookie = 'samaroh_guest=; Max-Age=0; Path=/';
  document.cookie = 'samaroh_business=; Max-Age=0; Path=/';
  window.sessionStorage.clear();
  await Promise.all([guestDb.businesses.clear(), guestDb.business_members.clear()]);
});

describe('Choose a business page', () => {
  async function seed() {
    await guestDb.businesses.bulkAdd([
      business('biz-shree', 'Shree Ganesh Marriage Hall', GUEST_USER_ID),
      business('biz-royal', 'Royal Banquet & Lawns', 'another-owner'),
      business('biz-krishna', 'Krishna Vatika', GUEST_USER_ID),
    ]);
    await guestDb.business_members.add({
      id: 'm1',
      business_id: 'biz-royal',
      invited_email: 'me@example.com',
      user_id: GUEST_USER_ID,
      display_name: 'Me',
      is_owner: false,
      status: 'active',
      permissions: {},
      created_at: '2026-01-01T00:00:00Z',
      deleted_at: null,
    });
  }

  it('lists the usable businesses in resolver order, none current, Create last', async () => {
    await seed();
    renderWithIntl(<ChooseBusinessScreen />);
    expect(screen.getByRole('heading', { level: 1, name: en.business.picker.title })).toBeInTheDocument();
    expect(screen.getByText(en.business.picker.subtitle)).toBeInTheDocument();
    const list = await screen.findByTestId('business-list');
    await waitFor(() => expect(within(list).getAllByRole('button')).toHaveLength(3));
    const rows = within(list).getAllByRole('button');
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('Krishna Vatika'),
      expect.stringContaining('Shree Ganesh Marriage Hall'),
      expect.stringContaining('Royal Banquet & Lawns'),
    ]);
    expect(rows.filter((r) => r.hasAttribute('aria-current'))).toHaveLength(0);
    const buttons = screen.getAllByRole('button');
    expect(buttons[buttons.length - 1]).toHaveAccessibleName(en.business.switcher.create);
  });

  it('Create new business is there (last) while the list is still loading', () => {
    renderWithIntl(<ChooseBusinessScreen />);
    // First render: the resolution has not answered yet.
    expect(screen.getByLabelText(en.common.state.loading)).toBeInTheDocument();
    const buttons = screen.getAllByRole('button');
    expect(buttons[buttons.length - 1]).toHaveAccessibleName(en.business.switcher.create);
  });

  it('picking a business remembers it and reloads to the locale root', async () => {
    await seed();
    renderWithIntl(<ChooseBusinessScreen />);
    fireEvent.click(await screen.findByRole('button', { name: /Royal Banquet & Lawns/ }));
    expect(setActiveMock).toHaveBeenCalledWith('biz-royal', '/en');
  });

  it('Create new business opens the create page', async () => {
    await seed();
    renderWithIntl(<ChooseBusinessScreen />);
    fireEvent.click(await screen.findByRole('button', { name: en.business.switcher.create }));
    expect(pushMock).toHaveBeenCalledWith('/en/business/new');
  });
});

describe('Create new business page', () => {
  it('guest mode: needs an account, offers sign-in with the create intent', async () => {
    document.cookie = 'samaroh_guest=1; Path=/';
    mockedCreateRemoteClient.mockReturnValue({ auth: { getSession: jest.fn(async () => ({ data: { session: null } })) } });
    renderWithIntl(<CreateBusinessScreen />);
    expect(await screen.findByText(en.business.switcher.create_needs_account)).toBeInTheDocument();
    expect(screen.queryByLabelText(new RegExp(en.onboarding.create.name_label))).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: en.auth.sign_in.submit }));
    expect(pushMock).toHaveBeenCalledWith('/en/sign-in?intent=create_business');
  });

  it('guest mode on a build without Supabase: no dead-end sign-in button', async () => {
    document.cookie = 'samaroh_guest=1; Path=/';
    renderWithIntl(<CreateBusinessScreen />);
    expect(await screen.findByText(en.business.switcher.create_needs_account)).toBeInTheDocument();
    expect(screen.getByText(en.auth.sign_in.not_configured)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.auth.sign_in.submit })).not.toBeInTheDocument();
  });

  it('Cancel goes back to the app root, never through browser history', async () => {
    renderWithIntl(<CreateBusinessScreen />);
    fireEvent.click(await screen.findByRole('button', { name: en.common.action.cancel }));
    expect(replaceMock).toHaveBeenCalledWith('/en');
  });

  it('an account creates an owned business with its active owner row, then opens it', async () => {
    const inserts: Array<{ table: string; values: Record<string, unknown> }> = [];
    mockedCreateRemoteClient.mockReturnValue({
      auth: {
        getSession: jest.fn(async () => ({
          data: { session: { user: { id: 'uid-1', email: 'owner@example.com' } } },
        })),
      },
      from: (table: string) => ({
        insert: async (values: Record<string, unknown>) => {
          inserts.push({ table, values });
          return { error: null };
        },
      }),
    });
    renderWithIntl(<CreateBusinessScreen />);
    expect(screen.getByRole('heading', { level: 1, name: en.business.switcher.create })).toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText(new RegExp(en.onboarding.create.name_label)), {
      target: { value: 'Naya Mandap' },
    });
    fireEvent.change(screen.getByLabelText(new RegExp(en.onboarding.create.owner_label)), {
      target: { value: 'Prakash' },
    });
    fireEvent.click(screen.getByRole('button', { name: en.onboarding.create.submit }));

    await waitFor(() => expect(setActiveMock).toHaveBeenCalled());
    const biz = inserts.find((i) => i.table === 'businesses')?.values;
    const owner = inserts.find((i) => i.table === 'business_members')?.values;
    expect(biz).toMatchObject({ name: 'Naya Mandap', owner_name: 'Prakash', owner_user_id: 'uid-1' });
    expect(owner).toMatchObject({
      business_id: biz?.id,
      user_id: 'uid-1',
      invited_email: 'owner@example.com',
      is_owner: true,
      status: 'active',
    });
    expect(setActiveMock).toHaveBeenCalledWith(biz?.id, '/en');
  });

  /** In-memory businesses / business_members with PK uniqueness; `failOnce` fails one table's first insert. */
  function retryClient(failOnce: { table: string; afterWrite: boolean }) {
    type Row = Record<string, unknown>;
    const rows = { businesses: [] as Row[], business_members: [] as Row[] };
    let failed = false;
    return {
      rows,
      client: {
        auth: { getSession: jest.fn(async () => ({ data: { session: { user: { id: 'uid-1', email: 'o@x.in' } } } })) },
        from: (table: string) => {
          const list = rows[table as keyof typeof rows];
          return {
            insert: async (values: Row) => {
              if (list.some((r) => r.id === values.id)) {
                return { error: { message: 'duplicate key', code: '23505' } };
              }
              if (table === failOnce.table && !failed) {
                failed = true;
                if (failOnce.afterWrite) {
                  list.push(values); // landed, but the response was lost
                }
                return { error: { message: 'timeout', code: '57014' } };
              }
              list.push(values);
              return { error: null };
            },
            update: (patch: Row) => ({
              eq: async (_col: string, id: unknown) => {
                const row = list.find((r) => r.id === id);
                if (row) {
                  Object.assign(row, patch);
                }
                return { error: null };
              },
            }),
          };
        },
      },
    };
  }

  async function fillAndSubmit(name: string, ownerName = 'Prakash') {
    fireEvent.change(await screen.findByLabelText(new RegExp(en.onboarding.create.name_label)), {
      target: { value: name },
    });
    fireEvent.change(screen.getByLabelText(new RegExp(en.onboarding.create.owner_label)), {
      target: { value: ownerName },
    });
    fireEvent.click(screen.getByRole('button', { name: en.onboarding.create.submit }));
  }

  it.each([
    ['the owner row failed after the business row landed', 'business_members', false],
    ['the owner row landed but its response was lost', 'business_members', true],
    ['the business row landed but its response was lost', 'businesses', true],
  ])('a retry after a half-landed create completes the SAME business (%s)', async (_label, table, afterWrite) => {
    const { rows, client } = retryClient({ table, afterWrite });
    mockedCreateRemoteClient.mockReturnValue(client);
    renderWithIntl(<CreateBusinessScreen />);
    await fillAndSubmit('Naya Mandap');
    expect(await screen.findByText(en.onboarding.create.error)).toBeInTheDocument();

    // The user corrects the names, then retries.
    await fillAndSubmit('Naya Mandap Hall', 'Prakash Sharma');
    await waitFor(() => expect(setActiveMock).toHaveBeenCalled());
    expect(rows.businesses).toHaveLength(1);
    expect(rows.businesses[0]?.name).toBe('Naya Mandap Hall');
    expect(rows.businesses[0]?.owner_name).toBe('Prakash Sharma');
    expect(rows.business_members).toHaveLength(1);
    expect(rows.business_members[0]?.display_name).toBe('Prakash Sharma');
    expect(rows.business_members[0]?.business_id).toBe(rows.businesses[0]?.id);
    expect(setActiveMock).toHaveBeenCalledWith(rows.businesses[0]?.id, '/en');
  });

  /** A signed-in client whose usable set is `usableIds` (owned businesses), for Cancel. */
  function cancelClient(usableIds: string[]) {
    const result = (table: string) =>
      table === 'businesses'
        ? { data: usableIds.map((id) => ({ ...business(id, id, 'uid-1') })), error: null }
        : { data: [], error: null };
    return {
      auth: { getSession: jest.fn(async () => ({ data: { session: { user: { id: 'uid-1', email: 'o@x.in' } } } })) },
      from: (table: string) => {
        const builder: Record<string, unknown> = {};
        for (const m of ['select', 'eq', 'is', 'order']) {
          builder[m] = () => builder;
        }
        builder.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result(table)).then(resolve);
        return builder;
      },
    };
  }

  it('Cancel re-points the device memory at this tab\'s business before going to the root', async () => {
    window.sessionStorage.setItem('samaroh.business.tab', 'biz-tab');
    document.cookie = 'samaroh_business=biz-other-tab; Path=/';
    mockedCreateRemoteClient.mockReturnValue(cancelClient(['biz-tab', 'biz-other-tab']));
    renderWithIntl(<CreateBusinessScreen />);
    await screen.findByLabelText(new RegExp(en.onboarding.create.name_label));
    fireEvent.click(screen.getByRole('button', { name: en.common.action.cancel }));
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/en'));
    expect(document.cookie).toContain('samaroh_business=biz-tab');
  });

  it('Cancel never writes a tab memory the account can no longer use over the device memory', async () => {
    window.sessionStorage.setItem('samaroh.business.tab', 'biz-lost');
    document.cookie = 'samaroh_business=biz-other-tab; Path=/';
    mockedCreateRemoteClient.mockReturnValue(cancelClient(['biz-other-tab', 'biz-third']));
    renderWithIntl(<CreateBusinessScreen />);
    await screen.findByLabelText(new RegExp(en.onboarding.create.name_label));
    fireEvent.click(screen.getByRole('button', { name: en.common.action.cancel }));
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/en'));
    expect(document.cookie).toContain('samaroh_business=biz-other-tab');
  });

  it('a failed create stays on the form with the error and does not switch', async () => {
    mockedCreateRemoteClient.mockReturnValue({
      auth: { getSession: jest.fn(async () => ({ data: { session: { user: { id: 'uid-1', email: 'o@x.in' } } } })) },
      from: () => ({ insert: async () => ({ error: { message: 'denied' } }) }),
    });
    renderWithIntl(<CreateBusinessScreen />);
    fireEvent.change(await screen.findByLabelText(new RegExp(en.onboarding.create.name_label)), {
      target: { value: 'Naya Mandap' },
    });
    fireEvent.change(screen.getByLabelText(new RegExp(en.onboarding.create.owner_label)), {
      target: { value: 'Prakash' },
    });
    fireEvent.click(screen.getByRole('button', { name: en.onboarding.create.submit }));
    expect(await screen.findByText(en.onboarding.create.error)).toBeInTheDocument();
    expect(setActiveMock).not.toHaveBeenCalled();
  });
});
