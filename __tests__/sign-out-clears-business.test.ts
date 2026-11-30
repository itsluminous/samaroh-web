/**
 * @jest-environment node
 */
/**
 * Sign-out (`/auth/sign-out`) clears the remembered business
 * (`samaroh_business`) next to the guest flag, so the next sign-in on this
 * device — possibly another account — chooses again when it has 2+
 * businesses (multi-business, Option B; resolver ADR deferred this here).
 */
import { POST } from '@/app/auth/sign-out/route';
import { ACTIVE_BUSINESS_COOKIE } from '@/lib/business/activeBusiness';

const signOut = jest.fn(async () => ({ error: null }));
jest.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { signOut } }),
}));
jest.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === 'NEXT_LOCALE' ? { value: 'hi' } : undefined) }),
}));

describe('POST /auth/sign-out', () => {
  it('ends the session and expires the remembered business and the guest flag', async () => {
    const response = await POST(new Request('https://samaroh.example/auth/sign-out', { method: 'POST' }));
    expect(signOut).toHaveBeenCalled();
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('https://samaroh.example/hi/sign-in');

    const business = response.cookies.get(ACTIVE_BUSINESS_COOKIE);
    expect(business?.value).toBe('');
    expect(business?.maxAge).toBe(0);
    // Epoch Expires too: Next.js drops a zero Max-Age when it merges the
    // Supabase client's cookies() writes into this response (see route.ts).
    expect(business?.expires).toEqual(new Date(0));
    expect(business?.path).toBe('/');
    expect(response.cookies.get('samaroh_guest')?.maxAge).toBe(0);
    expect(response.headers.get('set-cookie')).toMatch(/samaroh_business=;[^,]*Expires=Thu, 01 Jan 1970/i);
  });
});
