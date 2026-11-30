import { cookies } from 'next/headers';
import { redirect } from '@/i18n/navigation';
import { ACTIVE_BUSINESS_COOKIE } from '@/lib/business/activeBusiness';
import { resolveLandingHref } from '@/lib/permissions/landing';
import { createClient } from '@/lib/supabase/server';

export default async function LocaleIndexPage(props: { params: Promise<{ locale: string }> }) {
  const { locale } = await props.params;
  // The Booking tab is the home section (§4.1) — but a member without
  // booking.view lands on their first visible section instead (§3), since
  // Booking is hidden from their nav and would show the no-access state.
  // The active business is the remembered one (cookie) when still usable.
  // Read only when Supabase is configured, so the no-env build is unchanged.
  const db = await createClient();
  const businessCookie = db ? (await cookies()).get(ACTIVE_BUSINESS_COOKIE)?.value : undefined;
  const href = await resolveLandingHref(db, businessCookie);
  redirect({ href, locale });
}
