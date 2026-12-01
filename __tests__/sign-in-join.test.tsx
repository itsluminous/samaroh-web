/**
 * SignInForm join path (§4.0 step 4): a signed-in user with no active
 * membership but a pending invitation gets the join step; accepting activates
 * the membership server-side (self-activation policy, shared migration 004)
 * and only a CONFIRMED activation enters the app. Supabase is a scripted fake.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { StrictMode } from 'react';
import en from '../messages/en.json';
import SignInForm from '@/components/SignInForm';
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

jest.mock('@/lib/supabase/client', () => ({
  createClient: jest.fn(() => null),
  createRemoteClient: jest.fn(() => null),
}));

const mockedCreateRemoteClient = createRemoteClient as jest.Mock;

interface QueryResult {
  data: unknown;
  error: null;
}

/**
 * Thenable PostgREST-builder fake: each `from(table)` call consumes the next
 * scripted result for that table, whatever chain of filters follows. Records
 * update payloads for assertions.
 */
function fakeClient(script: Record<string, QueryResult[]>) {
  const updates: Array<{ table: string; values: unknown }> = [];
  const from = jest.fn((table: string) => {
    const result: QueryResult = script[table]?.shift() ?? { data: [], error: null };
    const builder: Record<string, unknown> = {};
    const chain = jest.fn(() => builder);
    for (const method of ['select', 'eq', 'is', 'limit', 'order']) {
      builder[method] = chain;
    }
    builder.update = jest.fn((values: unknown) => {
      updates.push({ table, values });
      return builder;
    });
    builder.maybeSingle = jest.fn(async () => {
      const rows = result.data as unknown[] | null;
      return { data: rows?.[0] ?? null, error: null };
    });
    builder.then = (resolve: (value: QueryResult) => unknown) =>
      Promise.resolve(result).then(resolve);
    return builder;
  });
  return {
    updates,
    auth: {
      signInWithPassword: jest.fn(async () => ({
        data: { user: { id: 'uid-1' } },
        error: null,
      })),
      signUp: jest.fn(),
      signInWithOAuth: jest.fn(),
      getUser: jest.fn(async () => ({
        data: { user: { id: 'uid-1', email: 'prakash@example.com' } },
        error: null,
      })),
    },
    from,
  };
}

const inviteRow = {
  id: 'member-1',
  business_id: 'biz-1',
  display_name: 'Prakash',
  user_id: null,
  invited_email: 'prakash@example.com', // the signed-in email (signIn helper)
  businesses: { name: 'Sharma Palace' },
};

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

describe('SignInForm join path', () => {
  beforeEach(() => {
    mockedCreateRemoteClient.mockReset();
    pushMock.mockReset();
  });

  it('shows the join step when a pending invitation exists', async () => {
    const client = fakeClient({
      business_members: [
        { data: [], error: null }, // usable set: active memberships
        { data: [inviteRow], error: null }, // pending invites
      ],
      businesses: [{ data: [], error: null }], // usable set: visible businesses
    });
    mockedCreateRemoteClient.mockReturnValue(client);
    renderForm();
    await signIn();

    expect(await screen.findByRole('heading', { name: en.onboarding.join.title })).toBeInTheDocument();
    expect(screen.getByText('Sharma Palace')).toBeInTheDocument();
    expect(screen.getByText(en.onboarding.join.invited_as.replace('{name}', 'Prakash'))).toBeInTheDocument();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('activates the membership on accept and enters the app', async () => {
    const activated = { ...inviteRow, status: 'active', user_id: 'uid-1' };
    const client = fakeClient({
      business_members: [
        { data: [], error: null }, // usable set: active memberships
        { data: [inviteRow], error: null }, // pending invites
        { data: [activated], error: null }, // the activation UPDATE
      ],
      businesses: [{ data: [], error: null }],
    });
    mockedCreateRemoteClient.mockReturnValue(client);
    renderForm();
    await signIn();
    fireEvent.click(await screen.findByRole('button', { name: en.onboarding.join.accept }));

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/en'));
    expect(client.updates).toEqual([
      { table: 'business_members', values: { user_id: 'uid-1', status: 'active' } },
    ]);
  });

  it('stays on the join step with an error when the server refuses the activation', async () => {
    const client = fakeClient({
      business_members: [
        { data: [], error: null }, // usable set: active memberships
        { data: [inviteRow], error: null }, // pending invites
        { data: [], error: null }, // UPDATE refused by RLS: 0 rows
        { data: [{ id: 'member-1', status: 'invited', user_id: null }], error: null }, // re-read
      ],
      businesses: [{ data: [], error: null }],
    });
    mockedCreateRemoteClient.mockReturnValue(client);
    renderForm();
    await signIn();
    fireEvent.click(await screen.findByRole('button', { name: en.onboarding.join.accept }));

    expect(await screen.findByText(en.onboarding.join.accept_failed)).toBeInTheDocument();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('skips the join step entirely for an active membership', async () => {
    const client = fakeClient({
      // Usable set: one business, via an active membership.
      businesses: [{ data: [{ id: 'biz-9', name: 'Sharma Palace', owner_user_id: 'someone-else' }], error: null }],
      business_members: [{ data: [{ business_id: 'biz-9', permissions: {}, is_owner: false }], error: null }],
    });
    mockedCreateRemoteClient.mockReturnValue(client);
    renderForm();
    await signIn();

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/en'));
    expect(screen.queryByRole('heading', { name: en.onboarding.join.title })).not.toBeInTheDocument();
  });

  describe('resumed from the app root (?step=join)', () => {
    afterEach(() => window.history.replaceState(null, '', '/'));

    it('opens the join step for the live session without asking for a password (sign-up confirmation link)', async () => {
      window.history.replaceState(null, '', '/en/sign-in?step=join');
      const client = fakeClient({
        business_members: [
          { data: [], error: null }, // usable set: active memberships
          { data: [{ ...inviteRow, user_id: 'uid-1' }], error: null }, // linked at sign-up (016)
        ],
        businesses: [{ data: [], error: null }],
      });
      mockedCreateRemoteClient.mockReturnValue(client);
      renderForm();

      expect(await screen.findByRole('heading', { name: en.onboarding.join.title })).toBeInTheDocument();
      expect(screen.getByText('Sharma Palace')).toBeInTheDocument();
      expect(client.auth.signInWithPassword).not.toHaveBeenCalled();
      expect(client.auth.getUser).toHaveBeenCalled();
      // Read once and dropped, so Back from the app does not bounce through here again.
      expect(window.location.search).toBe('');
      // A way out without joining: Not now opens the app shell, whose Menu signs out.
      fireEvent.click(screen.getByRole('button', { name: en.business.invites.not_now }));
      expect(pushMock).toHaveBeenCalledWith('/en/booking');
    });

    it('with a usable business it continues into the app (replaces nothing it should not)', async () => {
      window.history.replaceState(null, '', '/en/sign-in?step=join');
      const client = fakeClient({
        businesses: [{ data: [{ id: 'biz-9', name: 'Sharma Palace', owner_user_id: 'uid-1' }], error: null }],
        business_members: [{ data: [], error: null }, { data: [], error: null }],
      });
      mockedCreateRemoteClient.mockReturnValue(client);
      renderForm();
      await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/en'));
      expect(window.location.search).toBe('');
    });

    it('resumes under StrictMode (effects run twice in dev)', async () => {
      window.history.replaceState(null, '', '/en/sign-in?step=join&intent=x#top');
      const client = fakeClient({
        business_members: [
          { data: [], error: null },
          { data: [{ ...inviteRow, user_id: 'uid-1' }], error: null },
        ],
        businesses: [{ data: [], error: null }],
      });
      mockedCreateRemoteClient.mockReturnValue(client);
      render(
        <StrictMode>
          <NextIntlClientProvider locale="en" messages={en}>
            <SignInForm />
          </NextIntlClientProvider>
        </StrictMode>,
      );
      expect(await screen.findByRole('heading', { name: en.onboarding.join.title })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: en.onboarding.join.accept })).toBeEnabled();
      // Both StrictMode effect runs read the session; only the second one resumes.
      expect(client.auth.getUser).toHaveBeenCalledTimes(2);
      // Only the step parameter goes; other parameters and the hash stay.
      expect(window.location.search).toBe('?intent=x');
      expect(window.location.hash).toBe('#top');
    });

    it('keeps the sign-in form when there is no session', async () => {
      window.history.replaceState(null, '', '/en/sign-in?step=join');
      const client = fakeClient({});
      client.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: null } as never);
      mockedCreateRemoteClient.mockReturnValue(client);
      renderForm();

      await waitFor(() => expect(client.auth.getUser).toHaveBeenCalled());
      expect(await screen.findByRole('button', { name: en.auth.sign_in.submit })).toBeEnabled();
      expect(client.from).not.toHaveBeenCalled();
    });

    it('without ?step=join a plain visit never reads the session', async () => {
      window.history.replaceState(null, '', '/en/sign-in');
      const client = fakeClient({});
      mockedCreateRemoteClient.mockReturnValue(client);
      renderForm();
      expect(await screen.findByRole('button', { name: en.auth.sign_in.submit })).toBeInTheDocument();
      expect(client.auth.getUser).not.toHaveBeenCalled();
    });
  });
});
