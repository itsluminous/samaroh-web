/**
 * The ONE active-business resolver (docs/decisions.md, "Active business").
 *
 * Every screen that needs "the business I am working on" — AppShell title and
 * permissions (`useMembership`), the Expenses/Inventory dialogs
 * (`useBusiness`), Booking (`fetchBusinessContext`) and the server landing
 * redirect (`resolveLandingHref`) — goes through `resolveActiveBusiness`, so
 * they can never disagree.
 *
 * Usable set = live businesses the user OWNS or holds an ACTIVE membership in.
 * "Rows I can select from `businesses`" is wider: a pending invitation makes
 * its business readable (shared migration 004 `businesses_select_invited`),
 * so visibility alone must never select a business.
 *
 * Active business = the `samaroh_business` cookie when it names a usable
 * business, else the deterministic default (`pickActiveBusiness`). The cookie
 * is a preference only: it is compared against the fetched usable set and
 * never sent to the database, so a tampered value can only fall back to the
 * default. RLS stays the real boundary.
 *
 * Isomorphic: no React, no `next/headers`, no `document` — callers pass the
 * cookie value in (`readActiveBusinessCookie` on the client, the request
 * cookie store on the server).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Business } from '@/lib/booking/types';

/** Device-local remembered choice; written by client script (the switcher), so not HttpOnly. */
export const ACTIVE_BUSINESS_COOKIE = 'samaroh_business';

/** One year, matching the locale cookie's persistence intent. */
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

export const BUSINESS_COLUMNS =
  'id, name, business_type, address, owner_name, logo_path, invoice_prefix, invoice_counter, owner_user_id';

/** The caller's own ACTIVE membership row (absent for a business they own without a member row). */
export interface ActiveMembershipRow {
  business_id: string;
  permissions: unknown;
  is_owner: boolean | null;
}

export interface UsableBusiness {
  business: Business;
  /** The user is `owner_user_id` — drives the default order ("owned first"). */
  owns: boolean;
  /** Owner by `owner_user_id`, or an active member row flagged `is_owner` (co-owner): full permissions. */
  isOwner: boolean;
  member: ActiveMembershipRow | null;
}

export interface ActiveBusinessResolution {
  /** Usable businesses in default order (see `sortUsableBusinesses`). */
  usable: UsableBusiness[];
  active: UsableBusiness | null;
  /** Query failure message; null on success (including "no usable business"). */
  error: string | null;
}

/** UTF-16 code-unit order on lower-cased names: identical on server (Node) and browser, unlike localeCompare. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Default order: businesses the user owns (`owner_user_id`) first — a
 * co-owner membership is not "owned" — then by name (case-insensitive), then
 * id as the final tiebreak so equal names still resolve the same way everywhere.
 */
export function sortUsableBusinesses(list: readonly UsableBusiness[]): UsableBusiness[] {
  return [...list].sort((a, b) => {
    if (a.owns !== b.owns) {
      return a.owns ? -1 : 1;
    }
    const byName = compareText((a.business.name ?? '').toLowerCase(), (b.business.name ?? '').toLowerCase());
    return byName !== 0 ? byName : compareText(a.business.id, b.business.id);
  });
}

/**
 * The first preference (in order) that names a usable business, else the
 * first in default order. Preferences are the cookie, then (client only) the
 * business already active in this session, so a rename or re-resolution never
 * switches business mid-session while the current one is still usable.
 */
export function pickActiveBusiness(
  usable: readonly UsableBusiness[],
  ...preferredIds: (string | null | undefined)[]
): UsableBusiness | null {
  for (const id of preferredIds) {
    const chosen = id ? usable.find((u) => u.business.id === id) : undefined;
    if (chosen) {
      return chosen;
    }
  }
  return sortUsableBusinesses(usable)[0] ?? null;
}

/** Owned ∪ active-membership businesses for `userId`, in default order. */
export async function listUsableBusinesses(
  db: SupabaseClient,
  userId: string,
): Promise<{ usable: UsableBusiness[]; error: string | null }> {
  const [bizResult, memberResult] = await Promise.all([
    db.from('businesses').select(BUSINESS_COLUMNS).is('deleted_at', null),
    db
      .from('business_members')
      .select('business_id, permissions, is_owner')
      .eq('user_id', userId)
      .eq('status', 'active')
      .is('deleted_at', null)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true }),
  ]);
  if (bizResult.error) {
    return { usable: [], error: bizResult.error.message };
  }
  if (memberResult.error) {
    return { usable: [], error: memberResult.error.message };
  }
  const members = new Map<string, ActiveMembershipRow>();
  // No uniqueness on (business_id, user_id): with duplicate active rows the
  // OLDEST one (query order) wins, deterministically.
  for (const row of (memberResult.data ?? []) as ActiveMembershipRow[]) {
    if (!members.has(row.business_id)) {
      members.set(row.business_id, row);
    }
  }
  const usable: UsableBusiness[] = [];
  for (const business of (bizResult.data ?? []) as Business[]) {
    const member = members.get(business.id) ?? null;
    const ownsIt = business.owner_user_id === userId;
    if (!ownsIt && !member) {
      continue; // visible (e.g. pending invite) but not usable
    }
    usable.push({ business, owns: ownsIt, isOwner: ownsIt || member?.is_owner === true, member });
  }
  return { usable: sortUsableBusinesses(usable), error: null };
}

export async function resolveActiveBusiness(
  db: SupabaseClient,
  userId: string,
  cookieId: string | null | undefined,
  currentId?: string | null,
): Promise<ActiveBusinessResolution> {
  const { usable, error } = await listUsableBusinesses(db, userId);
  return { usable, active: error ? null : pickActiveBusiness(usable, cookieId, currentId), error };
}

/** Client-side read of the remembered choice; null on the server or when unset. */
export function readActiveBusinessCookie(): string | null {
  if (typeof document === 'undefined') {
    return null;
  }
  for (const part of document.cookie.split(';')) {
    const eq = part.indexOf('=');
    if (eq !== -1 && part.slice(0, eq).trim() === ACTIVE_BUSINESS_COOKIE) {
      const raw = part.slice(eq + 1).trim();
      try {
        return decodeURIComponent(raw) || null;
      } catch {
        return null; // malformed escape: treat as unset, the default applies
      }
    }
  }
  return null;
}

/**
 * Switches the active business: remembers it in the cookie, then does a full
 * reload so every screen's state, the Drive folder memo and the resolvers
 * start fresh. The outbox needs no drain (queued payloads carry their own
 * business_id / row id). Used by the business switcher (later step); the
 * value is validated against the usable set on the next read, never trusted.
 */
export function setActiveBusiness(
  businessId: string,
  reloadTo = '/',
  navigate: (url: string) => void = (url) => window.location.assign(url),
): void {
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie =
    `${ACTIVE_BUSINESS_COOKIE}=${encodeURIComponent(businessId)}; Path=/; Max-Age=${COOKIE_MAX_AGE_SECONDS}` +
    `; SameSite=Lax${secure}`;
  navigate(sameOriginPath(reloadTo));
}

/**
 * `reloadTo` resolved the way the browser will resolve it (so a backslash, tabs and
 * newlines cannot smuggle in `//host`), accepted only when it stays on this
 * origin; anything else reloads the app root. Returns path + query + hash.
 */
export function sameOriginPath(reloadTo: string): string {
  try {
    const url = new URL(reloadTo, window.location.origin);
    if (url.origin === window.location.origin) {
      return `${url.pathname}${url.search}${url.hash}`;
    }
  } catch {
    // unparsable: fall through to the root
  }
  return '/';
}
