'use client';

/**
 * Pending invitations for the business switcher and Choose a business:
 * loaded when `enabled` (switcher open / picker shown) for a signed-in
 * account, never in guest mode (the on-device store has no invitations) or
 * without Supabase. `accept` activates one; the caller then opens that
 * business (cookie + reload). A failed accept marks the row; a failed load
 * just shows no invitations.
 */
import { useCallback, useEffect, useState } from 'react';
import { useActiveBusiness } from '@/lib/business/BusinessProvider';
import { acceptInvite, fetchPendingInvites, type PendingInvite } from '@/lib/business/invitations';
import { isGuestMode } from '@/lib/guest/guest';

export interface Invitations {
  invites: PendingInvite[];
  acceptingId: string | null;
  failedId: string | null;
  /** Resolves true once the invitation is confirmed active. */
  accept: (invite: PendingInvite) => Promise<boolean>;
}

export function useInvitations(enabled: boolean): Invitations {
  const { supabase, userId, usable } = useActiveBusiness();
  const [invites, setInvites] = useState<PendingInvite[]>([]);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);

  const usableIds = usable.map((u) => u.business.id).join(',');

  // A fresh open shows no stale error (a re-read after a failed accept keeps it).
  useEffect(() => {
    if (enabled) {
      setFailedId(null);
    }
  }, [enabled]);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!enabled || !supabase || !userId || isGuestMode()) {
      return;
    }
    let cancelled = false;
    void (async () => {
      const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      const list = await fetchPendingInvites(supabase, {
        userId,
        email: data.session?.user.email,
        usableBusinessIds: usableIds ? usableIds.split(',') : [],
      });
      if (!cancelled) {
        setInvites(list);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, supabase, userId, usableIds, reload]);

  const accept = useCallback(
    async (invite: PendingInvite) => {
      if (!supabase || !userId) {
        return false;
      }
      setFailedId(null);
      setAcceptingId(invite.id);
      const ok = await acceptInvite(supabase, invite, userId);
      if (!ok) {
        setFailedId(invite.id);
        setAcceptingId(null);
        // It may have been withdrawn or accepted elsewhere: re-read the list
        // (a row that is still pending keeps its error).
        setReload((n) => n + 1);
      }
      // On success the caller reloads into the business; keep the buttons disabled meanwhile.
      return ok;
    },
    [supabase, userId],
  );

  return { invites, acceptingId, failedId, accept };
}
