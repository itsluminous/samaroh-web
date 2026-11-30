/**
 * Server-side landing resolution for the locale root. Resolves the ACTIVE
 * business with the same resolver as the client (`src/lib/business/`; the
 * page passes the request's `samaroh_business` cookie) so the root redirect
 * lands on the first section the member can actually see in that business (a
 * member without `booking.view` must not land on the hidden Booking tab).
 * Every degraded path (no Supabase, no session — incl. guest mode, no usable
 * business, query failure) falls back to `/booking`, the §4.1 home tab. With
 * 2+ usable businesses and no usable cookie it is `/business/choose`.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveActiveBusiness } from '@/lib/business/activeBusiness';
import { CHOOSE_BUSINESS_ROUTE } from '@/lib/business/routes';
import { normalizePermissions } from './permissions';
import { firstVisibleSection } from './visibility';

const HOME = '/booking';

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
    const { usable, active } = await resolveActiveBusiness(db, userId, activeBusinessCookie);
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
