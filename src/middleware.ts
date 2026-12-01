import { createServerClient } from '@supabase/ssr';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import createIntlMiddleware from 'next-intl/middleware';
import { stripLocale, localeOf } from '@/i18n/pathLocale';
import { routing } from '@/i18n/routing';
import { GUEST_COOKIE } from '@/lib/guest/guest';
import { getSupabaseEnv } from '@/lib/supabase/env';

const handleI18n = createIntlMiddleware(routing);

// Paths (locale-stripped) that are reachable without a session.
const PUBLIC_PATHS = ['/sign-in'];

export default async function middleware(request: NextRequest) {
  // 1. Locale negotiation / redirect / rewrite + NEXT_LOCALE cookie persistence.
  const response = handleI18n(request);

  // If i18n issued a redirect (e.g. / → /en), let it complete; the redirected
  // request passes through this middleware again for the auth check.
  if (response.headers.has('location')) {
    return response;
  }

  // 2. Session refresh + route protection — only when Supabase is configured.
  //    Without env vars the app stays fully navigable (scaffold/dev mode).
  const env = getSupabaseEnv();
  if (!env) {
    return response;
  }

  const supabase = createServerClient(env.url, env.anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Auth code return (PKCE): the sign-up confirmation link and the Google
  // round trip come back to the app root as `?code=…`. Exchange it here, on
  // the server, so the root's landing (src/lib/permissions/landing.ts) sees
  // the new session; before this, route protection dropped the code on its
  // way to /sign-in. The exchange needs the code-verifier cookie this browser
  // stored when it started the flow; a link opened elsewhere just fails and
  // the person signs in. Either way the code leaves the URL before any page
  // renders (not in history or Referer; it still reaches the host's access
  // log, acceptable as it is single use and bound to the PKCE verifier). An
  // existing session is kept as is.
  const authCode = request.nextUrl.searchParams.get('code');
  if (authCode) {
    if (!user) {
      await supabase.auth.exchangeCodeForSession(authCode).catch(() => undefined);
    }
    const clean = request.nextUrl.clone();
    clean.searchParams.delete('code');
    const redirect = NextResponse.redirect(clean);
    for (const cookie of response.cookies.getAll()) {
      redirect.cookies.set(cookie);
    }
    return redirect;
  }

  const pathname = request.nextUrl.pathname;
  const bare = stripLocale(pathname);
  const isPublic = PUBLIC_PATHS.some((p) => bare === p || bare.startsWith(`${p}/`));
  const isGuest = request.cookies.get(GUEST_COOKIE)?.value === '1';

  // A real session supersedes guest mode — drop the stale flag so the data
  // layer switches back to Supabase.
  if (user && isGuest) {
    response.cookies.set(GUEST_COOKIE, '', { maxAge: 0, path: '/' });
  }

  if (!user && !isPublic && !isGuest) {
    const url = request.nextUrl.clone();
    url.pathname = `/${localeOf(pathname)}/sign-in`;
    url.search = '';
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  // Skip API routes, the non-localized auth routes (sign-out), Next.js
  // internals and static files (anything with an extension).
  matcher: ['/((?!api|auth|_next|_vercel|.*\\..*).*)'],
};
