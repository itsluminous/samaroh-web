'use client';

/**
 * The signed-in member's ACTIVE business, ownership and the full normalized
 * permission set (shared/permissions/permissions-schema.json). Menu pages use
 * this to gate owner-only sections (Members) and `reports.view`; the AppShell
 * shows `business.name` as the title.
 *
 * Which business is active is decided once, by the BusinessProvider
 * (`src/lib/business/`): the `samaroh_business` cookie when it names a usable
 * business (owned or ACTIVE membership), else owned first, then by name.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { useMemo } from 'react';
import { useActiveBusiness } from '@/lib/business/BusinessProvider';
import type { Business } from '@/lib/booking/types';
import type { MemberPermissions } from './permissions';
import { emptyPermissions, normalizePermissions } from './permissions';

export interface Membership {
  supabase: SupabaseClient | null;
  business: Business | null;
  userId: string | null;
  isOwner: boolean;
  /** Normalized permission set; owners get every action implicitly. */
  permissions: MemberPermissions;
  loading: boolean;
  error: string | null;
  refresh: () => void;
}

function ownerPermissions(): MemberPermissions {
  const p = emptyPermissions();
  for (const mod of Object.values(p)) {
    for (const key of Object.keys(mod)) {
      (mod as Record<string, boolean>)[key] = true;
    }
  }
  return p;
}

export function useMembership(): Membership {
  const { supabase, userId, active, loading, error, refresh } = useActiveBusiness();
  return useMemo(() => {
    const isOwner = active?.isOwner ?? false;
    let permissions: MemberPermissions;
    if (!active) {
      permissions = emptyPermissions();
    } else if (isOwner) {
      permissions = ownerPermissions();
    } else {
      permissions = normalizePermissions(active.member?.permissions);
    }
    return { supabase, business: active?.business ?? null, userId, isOwner, permissions, loading, error, refresh };
  }, [supabase, userId, active, loading, error, refresh]);
}
