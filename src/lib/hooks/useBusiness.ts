'use client';

import type { SupabaseClient } from '@supabase/supabase-js';
import { useMemo } from 'react';
import { NO_BUSINESS, useActiveBusiness } from '@/lib/business/BusinessProvider';

export interface BusinessContextValue {
  /** Guarded browser Supabase client — null when env vars are missing. */
  supabase: SupabaseClient | null;
  /** Active business id (BusinessProvider; same business as the AppShell title). */
  businessId: string | null;
  /** Active business display name (for strings interpolating {business}). */
  businessName: string | null;
  /** Signed-in user id, needed for `created_by` columns. */
  userId: string | null;
  loading: boolean;
  /** Query/session failure; "no usable business" is reported as businessId null, not an error. */
  error: string | null;
}

/**
 * The active business for Expenses/Inventory writes. Resolved by the shared
 * BusinessProvider (`src/lib/business/`), so it is always the business the
 * title shows — never merely the oldest row RLS lets the user read.
 */
export function useBusiness(): BusinessContextValue {
  const { supabase, userId, active, loading, error } = useActiveBusiness();
  return useMemo(
    () => ({
      supabase,
      businessId: active?.business.id ?? null,
      businessName: active?.business.name ?? null,
      userId,
      loading,
      error: error === NO_BUSINESS ? null : error,
    }),
    [supabase, userId, active, loading, error],
  );
}
