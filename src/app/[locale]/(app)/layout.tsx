import type { ReactNode } from 'react';
import AppShell from '@/components/AppShell';
import GuestBanner from '@/components/GuestBanner';
import SessionLostBanner from '@/components/SessionLostBanner';
import { BusinessProvider } from '@/lib/business/BusinessProvider';
import OutboxSync from '@/lib/outbox/OutboxSync';

// Route group for the signed-in app. The middleware redirects unauthenticated
// users to /sign-in (when Supabase is configured), letting guest-mode cookies
// through. OutboxSync replays queued offline writes on load and on reconnect
// (§8); GuestBanner flags local-only storage while in guest mode;
// SessionLostBanner flags a signed-in tab whose session was revoked (ADR-089 parity).
// BusinessProvider resolves the ACTIVE business once for the shell and every
// section (src/lib/business/; no UI of its own).
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <BusinessProvider>
      <AppShell>
        <OutboxSync />
        <GuestBanner />
        <SessionLostBanner />
        {children}
      </AppShell>
    </BusinessProvider>
  );
}
