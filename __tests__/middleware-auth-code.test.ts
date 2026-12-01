/**
 * @jest-environment node
 *
 * Auth code return (PKCE): the sign-up confirmation link and the Google round
 * trip come back as `/<locale>?code=…`. The middleware exchanges the code on
 * the server (so the root landing sees the session) and always removes it
 * from the URL; an existing session is never replaced.
 */
import { NextRequest } from 'next/server';

const mockGetUser = jest.fn();
const mockExchange = jest.fn();
let mockSetAll: ((c: Array<{ name: string; value: string; options?: object }>) => void) | null = null;

jest.mock('@supabase/ssr', () => ({
  createServerClient: (_url: string, _key: string, opts: { cookies: { setAll: typeof mockSetAll } }) => {
    mockSetAll = opts.cookies.setAll;
    return { auth: { getUser: mockGetUser, exchangeCodeForSession: mockExchange } };
  },
}));

import middleware from '@/middleware';

const ORIGIN = 'http://localhost:3000';

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon';
  mockGetUser.mockReset();
  mockExchange.mockReset();
});

afterAll(() => {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
});

describe('middleware auth code exchange', () => {
  it('exchanges ?code= for a session and redirects to the same page without the code, keeping the session cookies', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });
    mockExchange.mockImplementation(async () => {
      mockSetAll?.([{ name: 'sb-test-auth-token', value: 'session', options: { path: '/' } }]);
      return { data: { session: {} }, error: null };
    });

    const response = await middleware(new NextRequest(`${ORIGIN}/en?code=abc123`));

    expect(mockExchange).toHaveBeenCalledWith('abc123');
    expect(response.status).toBeGreaterThanOrEqual(300);
    expect(response.headers.get('location')).toBe(`${ORIGIN}/en`);
    expect(response.cookies.get('sb-test-auth-token')?.value).toBe('session');
  });

  it('keeps other query parameters', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });
    mockExchange.mockResolvedValue({ data: { session: null }, error: { message: 'x' } });
    const response = await middleware(new NextRequest(`${ORIGIN}/en/business/new?code=abc&intent=create_business`));
    expect(response.headers.get('location')).toBe(`${ORIGIN}/en/business/new?intent=create_business`);
  });

  it('a failed exchange (link opened in another browser) still drops the code; route protection runs on the next request', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });
    mockExchange.mockResolvedValue({ data: { session: null }, error: { message: 'code verifier missing' } });
    const response = await middleware(new NextRequest(`${ORIGIN}/en?code=stale`));
    expect(response.headers.get('location')).toBe(`${ORIGIN}/en`);
  });

  it('never exchanges over an existing session', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'uid-1' } } });
    const response = await middleware(new NextRequest(`${ORIGIN}/en?code=abc`));
    expect(mockExchange).not.toHaveBeenCalled();
    expect(response.headers.get('location')).toBe(`${ORIGIN}/en`);
  });

  it('the bare root keeps the code through the locale redirect (confirmation link, Google redirectTo = origin)', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });
    const first = await middleware(new NextRequest(`${ORIGIN}/?code=abc`));
    expect(mockExchange).not.toHaveBeenCalled();
    expect(first.headers.get('location')).toBe(`${ORIGIN}/en?code=abc`);
  });

  it('keeps the locale cookie next-intl sets on the same response', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });
    mockExchange.mockResolvedValue({ data: { session: null }, error: { message: 'x' } });
    const response = await middleware(new NextRequest(`${ORIGIN}/hi-Latn?code=abc`, { headers: { cookie: 'NEXT_LOCALE=en' } }));
    expect(response.headers.get('location')).toBe(`${ORIGIN}/hi-Latn`);
    expect(response.cookies.get('NEXT_LOCALE')?.value).toBe('hi-Latn');
  });

  it('a request without a code is untouched (no exchange, signed-in page served)', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'uid-1' } } });
    const response = await middleware(new NextRequest(`${ORIGIN}/en/booking`));
    expect(mockExchange).not.toHaveBeenCalled();
    expect(response.headers.get('location')).toBeNull();
  });
});
