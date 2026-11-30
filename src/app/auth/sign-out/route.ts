import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { hasLocale } from 'next-intl';
import { routing } from '@/i18n/routing';
import { ACTIVE_BUSINESS_COOKIE } from '@/lib/business/activeBusiness';
import { GUEST_COOKIE } from '@/lib/guest/guest';
import { createClient } from '@/lib/supabase/server';

// Non-localized (excluded from the i18n middleware matcher). The app shell
// posts here; we end the session (and guest mode) and bounce back to the
// localized sign-in page.
export async function POST(request: Request) {
  const supabase = await createClient();
  if (supabase) {
    await supabase.auth.signOut();
  }

  const cookieStore = await cookies();
  const cookieLocale = cookieStore.get('NEXT_LOCALE')?.value;
  const locale = hasLocale(routing.locales, cookieLocale) ? cookieLocale : routing.defaultLocale;

  const response = NextResponse.redirect(new URL(`/${locale}/sign-in`, request.url), 303);
  // Expire with BOTH Max-Age=0 and an epoch Expires: when the Supabase client
  // has just written the session removal through `cookies()`, Next.js re-parses
  // this response's Set-Cookie headers and drops a zero Max-Age (falsy), so a
  // Max-Age-only deletion went out as an empty session cookie that lingered
  // until the browser closed. The Expires date survives that re-parse.
  const expire = { maxAge: 0, expires: new Date(0), path: '/' } as const;
  // Sign-out is also the way OUT of guest mode (local data stays on-device).
  response.cookies.set(GUEST_COOKIE, '', expire);
  // The remembered business goes too (multi-business): the next sign-in on
  // this device — possibly another account — chooses again when it has 2+
  // businesses. Same name and Path=/ as the client setter writes it.
  response.cookies.set(ACTIVE_BUSINESS_COOKIE, '', expire);
  return response;
}
