/**
 * Pending invitations of the signed-in account (shared migration 004): rows
 * of `business_members` with status `invited` that RLS
 * (`business_members_select_invited_self`) lets the invitee read, by user id
 * or by email. Used by the sign-in join / invitations step, the business
 * switcher and Choose a business (owner decision 2026-12-01: invitations are
 * offered at sign-in and in the switcher, also to an account that already
 * has a business).
 *
 * Accepting is the invitee's self-activation (`business_members_update_self_activation`
 * plus the guard trigger): only the caller's own pending row can move to
 * `active`, with its own user id. Only a CONFIRMED activation counts.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export interface PendingInvite {
  /** business_members row id. */
  id: string;
  business_id: string;
  /** The owner-assigned name the invitee will have in that business. */
  display_name: string;
  /** Business name — null until the invited-select policy is live server-side. */
  businessName: string | null;
}

/** Who is asking: invitations are matched to this account by user id or (unlinked) by email. */
export interface Invitee {
  userId: string;
  email: string | null | undefined;
  /** Businesses the account can already use (owned or active): never offered as invitations. */
  usableBusinessIds?: readonly string[];
}

interface InviteRow {
  id: string;
  business_id: string;
  display_name: string;
  user_id: string | null;
  invited_email: string | null;
  businesses: { name?: string } | { name?: string }[] | null;
}

/**
 * The account's OWN pending invitations; [] on any failure (never blocks
 * sign-in or the switcher). RLS alone is not enough: an owner can read every
 * pending row of their own business (002 `business_members_select`), so rows
 * are kept only when they name this account the way migration 004's
 * self-activation does — `user_id` = the caller, or no `user_id` and the
 * caller's email — and their business is not one the account already uses.
 */
export async function fetchPendingInvites(client: SupabaseClient, invitee: Invitee): Promise<PendingInvite[]> {
  try {
    const { data, error } = await client
      .from('business_members')
      .select('id, business_id, display_name, user_id, invited_email, businesses(name)')
      .eq('status', 'invited')
      .eq('is_owner', false)
      .is('deleted_at', null);
    if (error) {
      return [];
    }
    // Lower-cased like migration 004's `auth_email()` comparison; the stored
    // email is not trimmed there, so it is not trimmed here either (a row
    // the server would refuse to activate is never offered).
    const email = (invitee.email ?? '').toLowerCase();
    const usable = new Set(invitee.usableBusinessIds ?? []);
    return ((data ?? []) as InviteRow[])
      .filter((row) => {
        const mine =
          row.user_id === invitee.userId ||
          (row.user_id === null && email !== '' && (row.invited_email ?? '').toLowerCase() === email);
        return mine && !usable.has(row.business_id);
      })
      .map((row) => {
        const biz = row.businesses;
        const name = Array.isArray(biz) ? biz[0]?.name : biz?.name;
        return { id: row.id, business_id: row.business_id, display_name: row.display_name, businessName: name ?? null };
      });
  } catch {
    return [];
  }
}

/**
 * Accepts an invitation: activates the caller's own pending row. True only
 * when the row is confirmed active for `userId` — the update's own result,
 * or a re-read (the signup auto-activation race may have activated it first).
 */
export async function acceptInvite(client: SupabaseClient, invite: PendingInvite, userId: string): Promise<boolean> {
  try {
    const { data } = await client
      .from('business_members')
      .update({ user_id: userId, status: 'active' })
      .eq('id', invite.id)
      .eq('status', 'invited')
      .select();
    if (data && data.length > 0) {
      return true;
    }
    const { data: row } = await client
      .from('business_members')
      .select('id, status, user_id')
      .eq('id', invite.id)
      .maybeSingle();
    return row?.status === 'active' && row.user_id === userId;
  } catch {
    return false;
  }
}
