'use client';

/**
 * BusinessProvider — the client-side home of the active business
 * (`src/lib/business/activeBusiness.ts`). Mounted once in the `(app)` layout
 * so the AppShell title, permissions and every section share ONE resolution.
 * `useMembership`, `useBusiness` and Booking read it through
 * `useActiveBusiness`; outside a provider (isolated component tests) the hook
 * resolves on its own with the same resolver.
 *
 * The layout stays mounted across client navigation, so the provider
 * re-resolves on every route change and on reconnect (as the per-screen
 * hooks used to on each mount): revoked access, new permissions and
 * a recovered network show up on the next navigation. Re-resolution is
 * stale-while-revalidate:
 *  - `loading` is true only until the first answer;
 *  - a FAILED re-resolution (offline, transient error) keeps the last good
 *    answer — the title, nav and Booking never blank out mid-session;
 *  - the business already active stays active while still usable (no
 *    mid-session switch on a rename); only the switcher changes it;
 *  - an unchanged `active` keeps its object identity, so consumers' effects
 *    keyed on it do not re-run.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { usePathname } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createClient } from '@/lib/supabase/client';
import {
  readActiveBusinessCookie,
  readTabBusiness,
  resolveActiveBusiness,
  writeTabBusiness,
  type UsableBusiness,
} from './activeBusiness';

export const NO_SESSION = 'no session';
export const NO_BUSINESS = 'no business';

/** A real lookup failure (offline, query error) — not "signed out" or "no usable business". */
export function isLoadFailure(error: string | null): boolean {
  return error !== null && error !== NO_SESSION && error !== NO_BUSINESS;
}

export interface ActiveBusinessState {
  /** Guarded browser client — null when Supabase env vars are missing. */
  supabase: SupabaseClient | null;
  userId: string | null;
  /** Usable businesses (owned ∪ active membership), default order. */
  usable: UsableBusiness[];
  active: UsableBusiness | null;
  /** True only until the first resolution completes. */
  loading: boolean;
  /** NO_SESSION, NO_BUSINESS, or a query failure message. */
  error: string | null;
  /** Re-resolve now (e.g. after Settings renames the business). */
  refresh: () => void;
}

type Resolved = Omit<ActiveBusinessState, 'supabase' | 'refresh'>;

const BusinessContext = createContext<ActiveBusinessState | null>(null);

const IDLE: Resolved = { userId: null, usable: [], active: null, loading: true, error: null };

async function resolve(supabase: SupabaseClient, currentId: string | null): Promise<Resolved> {
  // LOCAL session first (no auth-server round trip — getUser() fails on
  // flaky networks and would hide owner-only UI). RLS enforces the real
  // boundary, so an unvalidated id is fine for choosing what to show.
  // Guest mode's local client has no session; its getUser() is local.
  const { data: sessionData } = await supabase.auth.getSession();
  let uid = sessionData.session?.user.id ?? null;
  if (!uid) {
    const { data: auth, error: authError } = await supabase.auth.getUser();
    if (authError || !auth.user) {
      return { ...IDLE, loading: false, error: authError?.message ?? NO_SESSION };
    }
    uid = auth.user.id;
  }
  const r = await resolveActiveBusiness(supabase, uid, readActiveBusinessCookie(), currentId);
  return {
    userId: uid,
    usable: r.usable,
    active: r.active,
    loading: false,
    error: r.error ?? (r.active ? null : NO_BUSINESS),
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Applies a new resolution: failures after a good answer keep it; unchanged parts keep their identity. */
function mergeResolution(prev: Resolved, next: Resolved): Resolved {
  const hadAnswer = !prev.loading && prev.active !== null;
  const failed = next.error !== null && next.error !== NO_BUSINESS && next.active === null;
  if (hadAnswer && failed) {
    return prev;
  }
  const merged: Resolved = {
    ...next,
    active: same(prev.active, next.active) ? prev.active : next.active,
    usable: same(prev.usable, next.usable) ? prev.usable : next.usable,
  };
  return same(prev, merged) ? prev : merged;
}

/**
 * `enabled` false = an idle hook (a provider above answers). `tabScoped` (the
 * BusinessProvider only) reads and keeps this tab's business memory; the
 * standalone loaders (isolated components, the Choose a business page) never
 * write it, so the picker's default cannot pin a tab.
 */
function useActiveBusinessLoader(enabled: boolean, tabScoped = false): ActiveBusinessState {
  const supabase = useMemo(() => (enabled ? createClient() : null), [enabled]);
  const pathname = usePathname();
  const [state, setState] = useState<Resolved>(IDLE);
  const [nonce, setNonce] = useState(0);
  // Seeded from this tab's memory so a remount keeps the tab's business.
  const currentIdRef = useRef<string | null>(enabled && tabScoped ? readTabBusiness() : null);
  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      return;
    }
    window.addEventListener('online', refresh);
    return () => window.removeEventListener('online', refresh);
  }, [enabled, refresh]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    if (!supabase) {
      setState({ ...IDLE, loading: false });
      return;
    }
    let cancelled = false;
    resolve(supabase, currentIdRef.current)
      .catch((e: unknown): Resolved => ({ ...IDLE, loading: false, error: e instanceof Error ? e.message : String(e) }))
      .then((next) => {
        if (!cancelled) {
          setState((prev) => mergeResolution(prev, next));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, supabase, nonce, pathname]);

  useEffect(() => {
    const id = state.active?.business.id ?? null;
    currentIdRef.current = id;
    if (enabled && tabScoped && id) {
      writeTabBusiness(id);
    }
  }, [enabled, tabScoped, state.active]);

  return useMemo(() => ({ ...state, supabase, refresh }), [state, supabase, refresh]);
}

export function BusinessProvider({ children }: { children: ReactNode }) {
  const value = useActiveBusinessLoader(true, true);
  return <BusinessContext.Provider value={value}>{children}</BusinessContext.Provider>;
}

/** The active business from the nearest BusinessProvider, else resolved locally. */
export function useActiveBusiness(): ActiveBusinessState {
  const fromProvider = useContext(BusinessContext);
  const standalone = useActiveBusinessLoader(fromProvider === null);
  return fromProvider ?? standalone;
}
