/**
 * Restore access under shared migration 015 (member consent): an owner may not
 * make someone else's membership usable again (`active`, not deleted); only the
 * invitee's Accept does. Restore therefore re-invites (`revoked -> invited`) for
 * every row, linked to an account or not, and the person accepts again.
 *
 * The fake below enforces 015's owner-update guard (`guard_member_owner_update`)
 * on the PATCH the repo sends, so the test fails the way the live database does
 * once 015 is applied (42501), and also asserts the payload itself.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { reactivateMember, type MemberRecord } from '../membersRepo';

const OWNER = 'owner-uid';

interface Row extends MemberRecord {
  deleted_at: string | null;
}

/** Owner-session PostgREST fake: `from('business_members').update(patch).eq('id', x)`. */
function ownerClientEnforcing015(rows: Row[]) {
  const patches: Array<Record<string, unknown>> = [];
  const client = {
    from(table: string) {
      expect(table).toBe('business_members');
      return {
        update(patch: Record<string, unknown>) {
          patches.push(patch);
          return {
            async eq(column: string, id: string) {
              expect(column).toBe('id');
              const old = rows.find((r) => r.id === id);
              if (!old) {
                return { data: null, error: null };
              }
              const next = { ...old, ...patch } as Row;
              const wasUsable = old.status === 'active' && old.deleted_at === null;
              const becomesUsable = next.status === 'active' && next.deleted_at === null;
              // 015: becoming a usable membership is the invitee's step, unless the row is the owner's own.
              if (becomesUsable && !wasUsable && next.user_id !== OWNER) {
                return {
                  data: null,
                  error: { code: '42501', message: 'business_members: only the invitee can accept an invitation' },
                };
              }
              Object.assign(old, next);
              return { data: null, error: null };
            },
          };
        },
      };
    },
  };
  return { client: client as unknown as SupabaseClient, patches };
}

function revoked(id: string, userId: string | null): Row {
  return {
    id,
    invited_email: `${id}@example.com`,
    user_id: userId,
    display_name: id,
    is_owner: false,
    status: 'revoked',
    permissions: {},
    updated_at: '2026-11-30T00:00:00Z',
    deleted_at: null,
  };
}

describe('reactivateMember (Restore access) re-invites', () => {
  it('a member who had accepted (user_id set) goes back to invited, and the server accepts it', async () => {
    const row = revoked('accepted', 'member-uid');
    const { client, patches } = ownerClientEnforcing015([row]);

    await expect(reactivateMember(client, row)).resolves.toBeUndefined();

    expect(patches).toHaveLength(1);
    expect(patches[0]).toMatchObject({ status: 'invited' });
    expect(row.status).toBe('invited');
    // The account link stays, so the person sees the invitation and accepts it.
    expect(row.user_id).toBe('member-uid');
  });

  it('a member who never signed in (no user_id) is re-invited too', async () => {
    const row = revoked('never', null);
    const { client, patches } = ownerClientEnforcing015([row]);

    await reactivateMember(client, row);

    expect(patches[0]).toMatchObject({ status: 'invited' });
    expect(row.status).toBe('invited');
  });

  it('never sends active, for any row', async () => {
    const rows = [revoked('a', 'member-uid'), revoked('b', null)];
    const { client, patches } = ownerClientEnforcing015(rows);
    for (const r of rows) {
      await reactivateMember(client, r);
    }
    expect(patches.map((p) => p.status)).toEqual(['invited', 'invited']);
    expect(patches.some((p) => 'user_id' in p)).toBe(false);
  });
});
