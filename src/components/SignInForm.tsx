'use client';

import GoogleIcon from '@mui/icons-material/Google';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Divider from '@mui/material/Divider';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useLocale, useTranslations } from 'next-intl';
import type { FormEvent } from 'react';
import { useEffect, useMemo, useState } from 'react';
import CreateBusinessForm from '@/components/business/CreateBusinessForm';
import { useRouter } from '@/i18n/navigation';
import { forgetTabBusiness, listUsableBusinesses, readActiveBusinessCookie } from '@/lib/business/activeBusiness';
import { CHOOSE_BUSINESS_ROUTE, CREATE_BUSINESS_ROUTE, CREATE_INTENT } from '@/lib/business/routes';
import { enterGuestMode, leaveGuestMode } from '@/lib/guest/guest';
import { hasGuestBusiness } from '@/lib/guest/seed';
import { createRemoteClient } from '@/lib/supabase/client';

type Mode = 'sign_in' | 'sign_up';
type Step = 'auth' | 'setup' | 'join' | 'load_error';

/**
 * `?intent=create_business`: sent here by Create new business in guest mode
 * (a new business needs an account). Read from `window.location` after mount
 * (no `useSearchParams`, so the page keeps static rendering).
 */
function readIntent(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  return new URLSearchParams(window.location.search).get('intent');
}

interface Notice {
  severity: 'error' | 'info';
  text: string;
}

/** A pending invitation for the signed-in email (§4.0 step 4 — join path). */
interface PendingInvite {
  id: string;
  business_id: string;
  display_name: string;
  /** Business name — null until the invited-select policy is live server-side. */
  businessName: string | null;
}

const MIN_PASSWORD_LENGTH = 6;

export default function SignInForm() {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  // Always the real Supabase client here: auth must reach the server even
  // while a guest cookie is set (guest.ts). Null when unconfigured.
  const supabase = useMemo(() => createRemoteClient(), []);

  const [mode, setMode] = useState<Mode>('sign_in');
  const [step, setStep] = useState<Step>('auth');
  const [setupForGuest, setSetupForGuest] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [userId, setUserId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [invites, setInvites] = useState<PendingInvite[]>([]);
  const [createIntent, setCreateIntent] = useState(false);

  const configured = supabase !== null;

  useEffect(() => {
    setCreateIntent(readIntent() === CREATE_INTENT);
    // Any sign-in from this page (password, sign-up, or the Google round trip,
    // which never comes back through continueAfterAuth) starts without the
    // tab memory of an earlier session: the device memory (cookie) decides.
    forgetTabBusiness();
  }, []);

  /**
   * Into the app through the locale root: the server picks the landing (the
   * first section this member can see in the active business; Choose a
   * business when 2+ and nothing usable is remembered) — the same rule for
   * every way in.
   */
  function goToApp() {
    router.push('/');
    router.refresh();
  }

  /** Pending invitations for this account (RLS scopes rows to the caller). */
  async function fetchInvites(client: SupabaseClient): Promise<PendingInvite[]> {
    const { data } = await client
      .from('business_members')
      .select('id, business_id, display_name, businesses(name)')
      .eq('status', 'invited')
      .eq('is_owner', false)
      .is('deleted_at', null);
    return (data ?? []).map((row) => {
      const biz = row.businesses as { name?: string } | { name?: string }[] | null;
      const name = Array.isArray(biz) ? biz[0]?.name : biz?.name;
      return {
        id: row.id as string,
        business_id: row.business_id as string,
        display_name: row.display_name as string,
        businessName: name ?? null,
      };
    });
  }

  /**
   * After a live session exists, count the USABLE businesses (owned or ACTIVE
   * membership — the resolver's set; a pending invite makes a business row
   * visible without making it usable):
   *  - 2+ and the remembered choice (`samaroh_business`, cleared at sign-out)
   *    is not one of them → Choose a business (`/business/choose`);
   *  - 1, or 2+ with a usable remembered choice → the app;
   *  - 0 → pending invitations (join step), else business setup.
   * Arriving from guest mode's Create new business with 1+ goes straight to
   * the create page instead. A failed lookup shows the list error with
   * Retry rather than guessing (it must not offer setup to an account that
   * already has businesses).
   */
  async function continueAfterAuth(client: SupabaseClient, uid: string) {
    leaveGuestMode();
    // A fresh sign-in decides by the device memory (cookie) alone: a tab
    // memory left by an earlier session in this tab must not override it.
    forgetTabBusiness();
    setUserId(uid);
    const { usable, error } = await listUsableBusinesses(client, uid);
    if (error) {
      setStep('load_error');
      return;
    }
    if (usable.length > 0 && createIntent) {
      router.push(CREATE_BUSINESS_ROUTE);
      return;
    }
    if (usable.length >= 2) {
      const remembered = readActiveBusinessCookie();
      if (remembered && usable.some((u) => u.business.id === remembered)) {
        goToApp();
        return;
      }
      router.push(CHOOSE_BUSINESS_ROUTE);
      return;
    }
    if (usable.length === 1) {
      goToApp();
      return;
    }
    const pending = await fetchInvites(client);
    if (pending.length > 0) {
      setInvites(pending);
      setStep('join');
      return;
    }
    setSetupForGuest(false);
    setStep('setup');
  }

  /**
   * Accepts an invitation: activates the caller's own pending row server-side
   * (self-activation policy, shared migration 004). Only a CONFIRMED activation
   * enters the app — an already-active row (signup auto-activation race) also
   * counts. Anything else stays on the join step with an error.
   */
  async function handleAcceptInvite(invite: PendingInvite) {
    if (!supabase || !userId) {
      return;
    }
    setNotice(null);
    setSubmitting(true);
    try {
      const { data } = await supabase
        .from('business_members')
        .update({ user_id: userId, status: 'active' })
        .eq('id', invite.id)
        .eq('status', 'invited')
        .select();
      if (data && data.length > 0) {
        goToApp();
        return;
      }
      const { data: row } = await supabase
        .from('business_members')
        .select('id, status, user_id')
        .eq('id', invite.id)
        .maybeSingle();
      if (row?.status === 'active' && row.user_id === userId) {
        goToApp();
        return;
      }
      setNotice({ severity: 'error', text: t('onboarding.join.accept_failed') });
    } finally {
      setSubmitting(false);
    }
  }

  /** "Check again" on the join step — re-pulls invitations from the server. */
  async function handleRefreshInvites() {
    if (!supabase) {
      return;
    }
    setNotice(null);
    setSubmitting(true);
    try {
      setInvites(await fetchInvites(supabase));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAuthSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) {
      return;
    }
    setNotice(null);

    if (mode === 'sign_up' && password.length < MIN_PASSWORD_LENGTH) {
      setNotice({ severity: 'error', text: t('auth.sign_up.password_min') });
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'sign_in') {
        const { data, error } = await supabase.auth.signInWithPassword({ email, password });
        if (error || !data.user) {
          setNotice({ severity: 'error', text: t('auth.sign_in.error') });
          return;
        }
        await continueAfterAuth(supabase, data.user.id);
        return;
      }

      const { data, error } = await supabase.auth.signUp({ email, password });
      if (error) {
        setNotice({ severity: 'error', text: t('auth.sign_up.error') });
        return;
      }
      // Supabase obfuscates existing emails: user comes back with no identities.
      if (data.user && (data.user.identities?.length ?? 0) === 0) {
        setNotice({ severity: 'error', text: t('auth.sign_up.exists') });
        return;
      }
      if (!data.session) {
        // Email confirmation required before the first sign-in.
        setNotice({ severity: 'info', text: t('auth.sign_up.confirm_email') });
        setMode('sign_in');
        return;
      }
      await continueAfterAuth(supabase, data.session.user.id);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleGoogle() {
    // Stub: OAuth redirect URL wiring (Supabase dashboard + Google Cloud
    // console) is completed in a later track; the button is functional once
    // the provider is configured server-side.
    if (!supabase) {
      return;
    }
    // Back to the app root (which asks which business with 2+), or straight
    // to Create new business when guest mode sent the user here to create one.
    const redirectTo = createIntent
      ? `${window.location.origin}/${locale}${CREATE_BUSINESS_ROUTE}`
      : window.location.origin;
    await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo } });
  }

  /** "Try without an account": local-only guest mode (see lib/guest). */
  async function handleGuest() {
    setNotice(null);
    enterGuestMode();
    if (await hasGuestBusiness()) {
      goToApp(); // returning guest — local data is still there
      return;
    }
    setSetupForGuest(true);
    setStep('setup');
  }

  /** Retry after a failed business lookup (load_error step). */
  async function handleRetryLookup() {
    if (!supabase || !userId) {
      return;
    }
    setSubmitting(true);
    try {
      await continueAfterAuth(supabase, userId);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Box
      sx={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        p: 2,
      }}
    >
      <Card sx={{ width: '100%', maxWidth: 400 }}>
        <CardContent>
          {step === 'auth' ? (
            <Stack spacing={2} component="form" onSubmit={handleAuthSubmit}>
              <Typography variant="h5" component="h1" color="primary" textAlign="center">
                {t('common.app_name')}
              </Typography>
              <Typography variant="h6" component="h2" textAlign="center">
                {mode === 'sign_in' ? t('auth.sign_in.title') : t('auth.sign_up.title')}
              </Typography>

              {!configured && <Alert severity="warning">{t('auth.sign_in.not_configured')}</Alert>}
              {createIntent && <Alert severity="info">{t('business.switcher.create_needs_account')}</Alert>}
              {notice && <Alert severity={notice.severity}>{notice.text}</Alert>}

              <TextField
                type="email"
                label={t('auth.sign_in.email_label')}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                disabled={!configured || submitting}
                autoComplete="email"
              />
              <TextField
                type="password"
                label={t('auth.sign_in.password_label')}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                disabled={!configured || submitting}
                autoComplete={mode === 'sign_in' ? 'current-password' : 'new-password'}
              />
              <Button type="submit" variant="contained" disabled={!configured || submitting}>
                {submitting
                  ? t('common.state.loading')
                  : mode === 'sign_in'
                    ? t('auth.sign_in.submit')
                    : t('auth.sign_up.submit')}
              </Button>
              <Button
                variant="text"
                size="small"
                // Pure view switch — usable even when Supabase is unconfigured
                // (the sign-up view shows the same warning + disabled inputs).
                disabled={submitting}
                onClick={() => {
                  setNotice(null);
                  setMode(mode === 'sign_in' ? 'sign_up' : 'sign_in');
                }}
              >
                {mode === 'sign_in' ? t('auth.mode.to_sign_up') : t('auth.mode.to_sign_in')}
              </Button>

              <Divider />

              <Button
                variant="outlined"
                startIcon={<GoogleIcon />}
                onClick={handleGoogle}
                disabled={!configured || submitting}
              >
                {t('auth.sign_in.google')}
              </Button>
              {/* Guest mode is fully local — available even without Supabase. */}
              <Button variant="text" onClick={handleGuest} disabled={submitting}>
                {t('onboarding.sign_in.continue_offline')}
              </Button>
            </Stack>
          ) : step === 'join' ? (
            <Stack spacing={2}>
              <Typography variant="h5" component="h1" color="primary" textAlign="center">
                {t('common.app_name')}
              </Typography>
              <Typography variant="h6" component="h2" textAlign="center">
                {t('onboarding.join.title')}
              </Typography>

              {notice && <Alert severity={notice.severity}>{notice.text}</Alert>}

              {invites.length === 0 && <Alert severity="info">{t('onboarding.join.empty')}</Alert>}
              {invites.map((invite) => (
                <Card key={invite.id} variant="outlined">
                  <CardContent>
                    <Stack spacing={1}>
                      <Typography variant="subtitle1">
                        {invite.businessName ?? invite.display_name}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        {t('onboarding.join.invited_as', { name: invite.display_name })}
                      </Typography>
                      <Button
                        variant="contained"
                        onClick={() => handleAcceptInvite(invite)}
                        disabled={submitting}
                      >
                        {t('onboarding.join.accept')}
                      </Button>
                    </Stack>
                  </CardContent>
                </Card>
              ))}
              <Button variant="outlined" onClick={handleRefreshInvites} disabled={submitting}>
                {t('onboarding.join.refresh')}
              </Button>
              <Button
                variant="text"
                onClick={() => {
                  setNotice(null);
                  setSetupForGuest(false);
                  setStep('setup');
                }}
                disabled={submitting}
              >
                {t('onboarding.create.title')}
              </Button>
            </Stack>
          ) : step === 'load_error' ? (
            <Stack spacing={2}>
              <Typography variant="h5" component="h1" color="primary" textAlign="center">
                {t('common.app_name')}
              </Typography>
              <Alert severity="error">{t('business.list.load_error')}</Alert>
              <Button variant="contained" onClick={handleRetryLookup} disabled={submitting}>
                {submitting ? t('common.state.loading') : t('common.action.retry')}
              </Button>
            </Stack>
          ) : (
            <Stack spacing={2}>
              <Typography variant="h5" component="h1" color="primary" textAlign="center">
                {t('common.app_name')}
              </Typography>
              <Typography variant="h6" component="h2" textAlign="center">
                {t('onboarding.create.title')}
              </Typography>

              {setupForGuest && <Alert severity="info">{t('guest.banner.message')}</Alert>}
              {notice && <Alert severity={notice.severity}>{notice.text}</Alert>}

              {setupForGuest ? (
                <CreateBusinessForm mode="guest" onCreated={goToApp} />
              ) : (
                <CreateBusinessForm
                  mode="account"
                  supabase={supabase}
                  owner={userId ? { userId, email } : null}
                  onCreated={goToApp}
                />
              )}
            </Stack>
          )}
        </CardContent>
      </Card>
    </Box>
  );
}
