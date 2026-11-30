/**
 * Creates a business owned by the signed-in account — the write behind the
 * create-business form, shared by the sign-in setup step (first business)
 * and Create new business (switcher / first-sign-in picker →
 * `/business/new`). Same rows as before the extraction: the business with
 * `owner_user_id = auth.uid()` (shared 002_rls `businesses_insert`), the
 * owner's own ACTIVE member row (`is_owner`, so the business is usable the
 * moment it exists) and the built-in event-type presets (best effort).
 *
 * A retry of the same form reuses its ids (see `createOwnedBusiness`).
 *
 * Online only, like the sign-in setup step always was: a business needs the
 * server to exist (RLS, owner id), so it is not queued in the outbox.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { seedEventTypes, type Translate } from '@/lib/booking/eventTypePresets';

export interface NewBusinessInput {
  name: string;
  businessType: string;
  address: string | null;
  ownerName: string;
}

export type CreateBusinessResult = { ok: true; businessId: string } | { ok: false };

/** Ids of one create attempt; the form keeps them across retries so a retry never makes a second business. */
export interface NewBusinessIds {
  businessId: string;
  memberId: string;
}

export function newBusinessIds(): NewBusinessIds {
  return { businessId: crypto.randomUUID(), memberId: crypto.randomUUID() };
}

/** Postgres unique violation: the row of an earlier attempt with the same ids already landed. */
const UNIQUE_VIOLATION = '23505';

function failed(error: { code?: string } | null): boolean {
  return error !== null && error.code !== UNIQUE_VIOLATION;
}

/**
 * Idempotent per `ids`: a retry after a partial failure (business row landed,
 * owner row or the response lost) re-sends the same ids, so the business row
 * reports a unique violation, which counts as done, instead of a second
 * business being created.
 */
export async function createOwnedBusiness(
  db: SupabaseClient,
  owner: { userId: string; email: string },
  input: NewBusinessInput,
  translate: Translate,
  ids: NewBusinessIds = newBusinessIds(),
): Promise<CreateBusinessResult> {
  const { businessId, memberId } = ids;
  const { error: bizError } = await db.from('businesses').insert({
    id: businessId,
    name: input.name,
    business_type: input.businessType,
    address: input.address,
    owner_name: input.ownerName,
    owner_user_id: owner.userId,
  });
  if (failed(bizError)) {
    return { ok: false };
  }
  if (bizError) {
    // An earlier attempt of this form already created the row: bring it in
    // line with what the form says now (the user may have edited it).
    const { error: refreshError } = await db
      .from('businesses')
      .update({
        name: input.name,
        business_type: input.businessType,
        address: input.address,
        owner_name: input.ownerName,
      })
      .eq('id', businessId);
    if (refreshError) {
      return { ok: false }; // the next retry tries again with the same ids
    }
  }
  const { error: memberError } = await db.from('business_members').insert({
    id: memberId,
    business_id: businessId,
    invited_email: owner.email,
    user_id: owner.userId,
    display_name: input.ownerName,
    is_owner: true,
    status: 'active',
    permissions: {},
  });
  if (failed(memberError)) {
    return { ok: false };
  }
  if (memberError) {
    // The owner row of an earlier attempt landed: keep its display name in
    // line with the owner name the form now says.
    const { error: refreshError } = await db
      .from('business_members')
      .update({ display_name: input.ownerName })
      .eq('id', memberId);
    if (refreshError) {
      return { ok: false };
    }
  }
  // Built-in event-type presets (best effort — never blocks creation;
  // reads fall back to the static template while migration 006 lags).
  await seedEventTypes(db, businessId, translate);
  return { ok: true, businessId };
}
