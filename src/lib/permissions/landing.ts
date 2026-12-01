/**
 * Server-side landing resolution for the locale root. Resolves the ACTIVE
 * business with the same resolver as the client (`src/lib/business/`; the
 * page passes the request's `samaroh_business` cookie) so the root redirect
 * lands on the first section the member can actually see in that business (a
 * member without `booking.view` must not land on the hidden Booking tab).
 * Every degraded path (no Supabase, no session — incl. guest mode, no usable
 * business, query failure) falls back to `/booking`, the §4.1 home tab. With
 * 2+ usable businesses and no usable cookie it is `/business/choose`. With NO
 * usable business but pending invitations of this account it is the sign-in
 * page's join step (Accept & join): since shared migration 016 a new account
 * is only linked to its invitations at sign-up, never made a member, so the
 * sign-up confirmation link lands here instead of Booking's no-business state.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveActiveBusiness } from '@/lib/business/activeBusiness';
import { fetchPendingInvites } from '@/lib/business/invitations';
import { CHOOSE_BUSINESS_ROUTE, HOME_ROUTE, SIGN_IN_JOIN_ROUTE } from '@/lib/business/routes';
import { normalizePermissions } from './permissions';
import { firstVisibleSection } from './visibility';

const HOME = HOME_ROUTE;

export async function resolveLandingHref(
  db: SupabaseClient | null,
  activeBusinessCookie?: string | null,
): Promise<string> {
  if (!db) {
    return HOME;
  }
  try {
    const { data: auth } = await db.auth.getUser();
    const userId = auth?.user?.id;
    if (!userId) {
      return HOME;
    }
    const { usable, active, error } = await resolveActiveBusiness(db, userId, activeBusinessCookie);
    // No usable business (and the lookup itself worked): pending invitations
    // of this account go to the join step. fetchPendingInvites keeps only the
    // caller's own rows and returns [] on any failure, so a failed read keeps
    // the old landing.
    if (usable.length === 0 && !error) {
      const pending = await fetchPendingInvites(db, { userId, email: auth.user?.email });
      return pending.length > 0 ? SIGN_IN_JOIN_ROUTE : HOME;
    }
    // 2+ usable businesses and no usable remembered choice: Choose a business
    // first (multi-business). Covers every way into the app root that skips
    // the password sign-in form — the Google return, the sign-up
    // confirmation link, the installed app's start URL, an account that
    // predates the switcher — and never fires with a valid cookie.
    if (usable.length >= 2 && !usable.some((u) => u.business.id === activeBusinessCookie)) {
      return CHOOSE_BUSINESS_ROUTE;
    }
    if (!active || active.isOwner) {
      return HOME;
    }
    return firstVisibleSection(normalizePermissions(active.member?.permissions), false);
  } catch {
    return HOME;
  }
}
