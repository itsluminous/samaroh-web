/**
 * Sign-in routing by the USABLE business count (multi-business, Option B):
 * 2+ with no usable remembered choice → Choose a business; 2+ with a usable
 * remembered choice → the app; exactly 1 → the app, no picker; 0 → the
 * existing create/join fork. Guest mode's Create new business arrives with
 * `?intent=create_business`: the needs-account notice shows, and an account
 * with businesses goes straight to the create page. A failed lookup shows the
 * list error with Retry. Supabase is a scripted fake (as in sign-in-join).
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import hi from '../messages/hi.json';
import hiLatn from '../messages/hi-Latn.json';
import SignInForm from '@/components/SignInForm';
import { setActiveBusiness } from '@/lib/business/activeBusiness';
import { createRemoteClient } from '@/lib/supabase/client';

const pushMock = jest.fn();
jest.mock('next/navigation', () => ({
  usePathname: () => '/en/sign-in',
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

jest.mock('@/lib/business/activeBusiness', () => ({
  ...jest.requireActual('@/lib/business/activeBusiness'),
  setActiveBusiness: jest.fn(),
}));
const setActiveMock = setActiveBusiness as jest.Mock;

jest.mock('@/lib/supabase/client', () => ({
  createClient: jest.fn(() => null),
  createRemoteClient: jest.fn(() => null),
}));
const mockedCreateRemoteClient = createRemoteClient as jest.Mock;

interface QueryResult {
  data: unknown;
  error: { message: string } | null;
}

function fakeClient(script: Record<string, QueryResult[]>) {
  const from = jest.fn((table: string) => {
    const result: QueryResult = script[table]?.shift() ?? { data: [], error: null };
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'is', 'limit', 'order', 'update']) {
      builder[method] = jest.fn(() => builder);
    }
    builder.maybeSingle = jest.fn(async () => ({ data: (result.data as unknown[] | null)?.[0] ?? null, error: null }));
    builder.then = (resolve: (value: QueryResult) => unknown) => Promise.resolve(result).then(resolve);
    return builder;
  });
  return {
    auth: {
      signInWithPassword: jest.fn(async () => ({ data: { user: { id: 'uid-1' } }, error: null })),
      signUp: jest.fn(),
      signInWithOAuth: jest.fn(),
    },
    from,
  };
}

const owned = (id: string, name: string) => ({ id, name, owner_user_id: 'uid-1' });
const memberOf = (id: string, name: string) => ({ id, name, owner_user_id: 'someone-else' });
const activeRow = (businessId: string) => ({ business_id: businessId, permissions: {}, is_owner: false });

/** One lookup round: the businesses read and the active-membership read (`listUsableBusinesses`). */
function usable(businesses: unknown[], members: unknown[] = []) {
  return {
    businesses: [{ data: businesses, error: null }],
    business_members: [{ data: members, error: null }],
  };
}

function setCookie(value: string | null) {
  document.cookie = value === null ? 'samaroh_business=; Max-Age=0; Path=/' : `samaroh_business=${value}; Path=/`;
}

function renderForm() {
  return render(
    <NextIntlClientProvider locale="en" messages={en}>
      <SignInForm />
    </NextIntlClientProvider>,
  );
}

async function signIn() {
  fireEvent.change(screen.getByLabelText(new RegExp(en.auth.sign_in.email_label)), {
    target: { value: 'prakash@example.com' },
  });
  fireEvent.change(screen.getByLabelText(new RegExp(en.auth.sign_in.password_label)), {
    target: { value: 'secret123' },
  });
  fireEvent.click(screen.getByRole('button', { name: en.auth.sign_in.submit }));
}

beforeEach(() => {
  mockedCreateRemoteClient.mockReset();
  pushMock.mockReset();
  setActiveMock.mockReset();
  setCookie(null);
  window.sessionStorage.clear();
  window.history.replaceState({}, '', '/en/sign-in');
});

describe('sign-in: which business to open', () => {
  it('2+ usable businesses and nothing remembered → Choose a business', async () => {
    mockedCreateRemoteClient.mockReturnValue(
      fakeClient(usable([owned('b1', 'Alpha'), memberOf('b2', 'Beta')], [activeRow('b2')])),
    );
    renderForm();
    await signIn();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/en/business/choose'));
    expect(pushMock).not.toHaveBeenCalledWith('/en');
  });

  it('2+ usable businesses and a usable remembered choice → straight into the app', async () => {
    setCookie('b2');
    mockedCreateRemoteClient.mockReturnValue(
      fakeClient(usable([owned('b1', 'Alpha'), memberOf('b2', 'Beta')], [activeRow('b2')])),
    );
    renderForm();
    await signIn();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/en'));
    expect(pushMock).not.toHaveBeenCalledWith('/en/business/choose');
  });

  it('a remembered business that is not usable (another account, pending invite) still asks', async () => {
    setCookie('b-invited');
    mockedCreateRemoteClient.mockReturnValue(
      fakeClient(
        usable([owned('b1', 'Alpha'), owned('b3', 'Gamma'), memberOf('b-invited', 'Invited Hall')], []),
      ),
    );
    renderForm();
    await signIn();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/en/business/choose'));
  });

  it('exactly one usable business → the app, no picker (a visible pending invite does not count)', async () => {
    mockedCreateRemoteClient.mockReturnValue(
      fakeClient(usable([owned('b1', 'Alpha'), memberOf('b-invited', 'Invited Hall')], [])),
    );
    renderForm();
    await signIn();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/en'));
    expect(pushMock).not.toHaveBeenCalledWith('/en/business/choose');
  });

  it('a tab memory from an earlier session is dropped: the device memory decides', async () => {
    window.sessionStorage.setItem('samaroh.business.tab', 'b1');
    setCookie('b2');
    mockedCreateRemoteClient.mockReturnValue(
      fakeClient(usable([owned('b1', 'Alpha'), memberOf('b2', 'Beta')], [activeRow('b2')])),
    );
    renderForm();
    await signIn();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/en'));
    expect(window.sessionStorage.getItem('samaroh.business.tab')).toBeNull();
  });

  it('opening the sign-in page drops the tab memory (also covers the Google round trip)', () => {
    window.sessionStorage.setItem('samaroh.business.tab', 'b1');
    renderForm();
    expect(window.sessionStorage.getItem('samaroh.business.tab')).toBeNull();
  });

  it('no usable business and no invitation → the create step (unchanged fork)', async () => {
    mockedCreateRemoteClient.mockReturnValue(
      fakeClient({ ...usable([], []), business_members: [{ data: [], error: null }, { data: [], error: null }] }),
    );
    renderForm();
    await signIn();
    expect(await screen.findByRole('heading', { name: en.onboarding.create.title })).toBeInTheDocument();
    expect(screen.getByLabelText(new RegExp(en.onboarding.create.name_label))).toBeInTheDocument();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('a failed lookup shows the list error; Retry looks again', async () => {
    mockedCreateRemoteClient.mockReturnValue(
      fakeClient({
        businesses: [
          { data: null, error: { message: 'Failed to fetch' } },
          { data: [owned('b1', 'Alpha')], error: null },
        ],
        business_members: [
          { data: [], error: null },
          { data: [], error: null },
        ],
      }),
    );
    renderForm();
    await signIn();
    expect(await screen.findByText(en.business.list.load_error)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: en.onboarding.create.title })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: en.common.action.retry }));
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/en'));
  });
});

describe('sign-in: arriving from guest mode Create new business', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/en/sign-in?intent=create_business');
  });

  it('shows the needs-account notice', async () => {
    renderForm();
    expect(await screen.findByText(en.business.switcher.create_needs_account)).toBeInTheDocument();
  });

  it('an account that has businesses goes straight to Create new business', async () => {
    mockedCreateRemoteClient.mockReturnValue(
      fakeClient(usable([owned('b1', 'Alpha'), owned('b2', 'Beta')], [])),
    );
    renderForm();
    await screen.findByText(en.business.switcher.create_needs_account);
    await signIn();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/en/business/new'));
    expect(pushMock).not.toHaveBeenCalledWith('/en/business/choose');
  });

  it('Google sign-in carries the intent: it returns to Create new business', async () => {
    const client = fakeClient({});
    mockedCreateRemoteClient.mockReturnValue(client);
    renderForm();
    await screen.findByText(en.business.switcher.create_needs_account);
    fireEvent.click(screen.getByRole('button', { name: en.auth.sign_in.google }));
    await waitFor(() =>
      expect(client.auth.signInWithOAuth).toHaveBeenCalledWith({
        provider: 'google',
        options: { redirectTo: `${window.location.origin}/en/business/new` },
      }),
    );
  });

  it('without the intent there is no notice', async () => {
    window.history.replaceState({}, '', '/en/sign-in');
    renderForm();
    await screen.findByRole('button', { name: en.auth.sign_in.submit });
    expect(screen.queryByText(en.business.switcher.create_needs_account)).not.toBeInTheDocument();
  });
});

describe('sign-in: pending invitations when the account already has a business', () => {
  const inviteRow = {
    id: 'm-inv',
    business_id: 'b-inv',
    display_name: 'Ravi',
    user_id: null,
    invited_email: 'prakash@example.com', // the signed-in email (signIn helper)
    businesses: { name: 'Mangalam Garden' },
  };

  /** Usable lookup (businesses + active rows), then the pending-invitations read, then the accept update. */
  function script(businesses: unknown[], active: unknown[], acceptResult: unknown[] = []) {
    return {
      businesses: [{ data: businesses, error: null }],
      business_members: [
        { data: active, error: null },
        { data: [inviteRow], error: null },
        { data: acceptResult, error: null },
        { data: [], error: null },
      ],
    };
  }

  it('one business + an invitation: the invitations step first, Not now goes into the app', async () => {
    mockedCreateRemoteClient.mockReturnValue(fakeClient(script([owned('b1', 'Alpha')], [])));
    renderForm();
    await signIn();
    expect(await screen.findByRole('heading', { name: en.onboarding.join.title })).toBeInTheDocument();
    expect(screen.getByText(en.business.invites.sign_in_subtitle)).toBeInTheDocument();
    expect(screen.getByText('Mangalam Garden')).toBeInTheDocument();
    // Not the 0-business join step: no Create business there (Check again stays).
    expect(screen.queryByRole('button', { name: en.onboarding.create.title })).not.toBeInTheDocument();
    expect(pushMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: en.business.invites.not_now }));
    expect(pushMock).toHaveBeenCalledWith('/en');
  });

  it('two businesses, nothing remembered: Not now goes to Choose a business', async () => {
    mockedCreateRemoteClient.mockReturnValue(
      fakeClient(script([owned('b1', 'Alpha'), memberOf('b2', 'Beta')], [activeRow('b2')])),
    );
    renderForm();
    await signIn();
    fireEvent.click(await screen.findByRole('button', { name: en.business.invites.not_now }));
    expect(pushMock).toHaveBeenCalledWith('/en/business/choose');
  });

  it('Accept & join activates the invitation and opens that business', async () => {
    mockedCreateRemoteClient.mockReturnValue(fakeClient(script([owned('b1', 'Alpha')], [], [{ id: 'm-inv' }])));
    renderForm();
    await signIn();
    fireEvent.click(await screen.findByRole('button', { name: en.onboarding.join.accept }));
    await waitFor(() => expect(setActiveMock).toHaveBeenCalledWith('b-inv', '/en'));
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('a failed accept keeps the step with the error', async () => {
    mockedCreateRemoteClient.mockReturnValue(fakeClient(script([owned('b1', 'Alpha')], [], [])));
    renderForm();
    await signIn();
    fireEvent.click(await screen.findByRole('button', { name: en.onboarding.join.accept }));
    expect(await screen.findByText(en.onboarding.join.accept_failed)).toBeInTheDocument();
    expect(setActiveMock).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: en.business.invites.not_now })).toBeEnabled();
  });

  it('two businesses and a usable remembered one: Not now goes straight into the app', async () => {
    setCookie('b2');
    mockedCreateRemoteClient.mockReturnValue(
      fakeClient(script([owned('b1', 'Alpha'), memberOf('b2', 'Beta')], [activeRow('b2')])),
    );
    renderForm();
    await signIn();
    fireEvent.click(await screen.findByRole('button', { name: en.business.invites.not_now }));
    expect(pushMock).toHaveBeenCalledWith('/en');
  });

  it('an owner never sees the pending invitations of their own business', async () => {
    const someoneElse = { ...inviteRow, id: 'm-sita', invited_email: 'sita@example.com', business_id: 'b1' };
    mockedCreateRemoteClient.mockReturnValue(
      fakeClient({
        businesses: [{ data: [owned('b1', 'Alpha')], error: null }],
        business_members: [{ data: [], error: null }, { data: [someoneElse], error: null }],
      }),
    );
    renderForm();
    await signIn();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/en'));
    expect(screen.queryByText(en.business.invites.sign_in_subtitle)).not.toBeInTheDocument();
  });

  it('arriving to create a business skips the invitations step', async () => {
    window.history.replaceState({}, '', '/en/sign-in?intent=create_business');
    mockedCreateRemoteClient.mockReturnValue(fakeClient(script([owned('b1', 'Alpha')], [])));
    renderForm();
    await screen.findByText(en.business.switcher.create_needs_account);
    await signIn();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/en/business/new'));
    expect(screen.queryByText(en.business.invites.sign_in_subtitle)).not.toBeInTheDocument();
  });

  for (const [locale, messages] of [['hi', hi], ['hi-Latn', hiLatn]] as const) {
    it(`the invitations step in ${locale}`, async () => {
      mockedCreateRemoteClient.mockReturnValue(fakeClient(script([owned('b1', 'Alpha')], [])));
      render(
        <NextIntlClientProvider locale={locale} messages={messages}>
          <SignInForm />
        </NextIntlClientProvider>,
      );
      fireEvent.change(screen.getByLabelText(new RegExp(messages.auth.sign_in.email_label)), {
        target: { value: 'prakash@example.com' },
      });
      fireEvent.change(screen.getByLabelText(new RegExp(messages.auth.sign_in.password_label)), {
        target: { value: 'secret123' },
      });
      fireEvent.click(screen.getByRole('button', { name: messages.auth.sign_in.submit }));
      expect(await screen.findByText(messages.business.invites.sign_in_subtitle)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: messages.business.invites.not_now })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: messages.onboarding.join.accept })).toBeInTheDocument();
    });
  }

  it('no invitation: straight into the app, as before', async () => {
    mockedCreateRemoteClient.mockReturnValue(
      fakeClient({ businesses: [{ data: [owned('b1', 'Alpha')], error: null }], business_members: [{ data: [], error: null }, { data: [], error: null }] }),
    );
    renderForm();
    await signIn();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/en'));
    expect(screen.queryByText(en.business.invites.sign_in_subtitle)).not.toBeInTheDocument();
  });
});
