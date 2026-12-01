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
import { useEffect, useMemo, useRef, useState } from 'react';
import CreateBusinessForm from '@/components/business/CreateBusinessForm';
import { useRouter } from '@/i18n/navigation';
import {
  forgetTabBusiness,
  listUsableBusinesses,
  readActiveBusinessCookie,
  setActiveBusiness,
  type UsableBusiness,
} from '@/lib/business/activeBusiness';
import { acceptInvite, fetchPendingInvites, type PendingInvite } from '@/lib/business/invitations';
import { CHOOSE_BUSINESS_ROUTE, CREATE_BUSINESS_ROUTE, CREATE_INTENT, JOIN_STEP } from '@/lib/business/routes';

/** The §4.1 home tab, inside the app shell (the join step's Not now). */
const HOME_ROUTE = '/booking';
import { enterGuestMode, leaveGuestMode } from '@/lib/guest/guest';
import { hasGuestBusiness } from '@/lib/guest/seed';
import { createRemoteClient } from '@/lib/supabase/client';

type Mode = 'sign_in' | 'sign_up';
/**
 * `join`: no usable business yet, pending invitations (or Create).
 * `invites`: the account already has a business AND pending invitations —
 * offered once per sign-in with Not now (owner decision 2026-12-01).
 */
type Step = 'auth' | 'setup' | 'join' | 'invites' | 'load_error';

/**
 * `?intent=create_business`: sent here by Create new business in guest mode
 * (a new business needs an account). Read from `window.location` after mount
 * (no `useSearchParams`, so the page keeps static rendering).
 */
function readIntent(): string | null {
  return readQuery('intent');
}

function readQuery(name: string): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  return new URLSearchParams(window.location.search).get(name);
}

/**
 * Removes one query parameter from the address bar, keeping the router's
 * history state (its `__NA` tree, so Back still restores this entry). Next's
 * own `canonicalUrl` keeps the parameter until its next commit for this entry;
 * this page leaves by `router.push` (into the app) or stays, so no such commit
 * writes it back in practice.
 */
function dropQuery(name: string) {
  const url = new URL(window.location.href);
  url.searchParams.delete(name);
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}

interface Notice {
  severity: 'error' | 'info';
  text: string;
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
  // The usable set found at sign-in, for Not now on the invitations step.
  const usableRef = useRef<readonly UsableBusiness[]>([]);
  const accountEmailRef = useRef('');
  const [createIntent, setCreateIntent] = useState(false);

  const configured = supabase !== null;

  useEffect(() => {
    setCreateIntent(readIntent() === CREATE_INTENT);
    // Any sign-in from this page (password, sign-up, or the Google round trip,
    // which never comes back through continueAfterAuth) starts without the
    // tab memory of an earlier session: the device memory (cookie) decides.
    forgetTabBusiness();
    // `?step=join`: the app root sent a signed-in account with no usable
    // business but pending invitations here (sign-up confirmation link,
    // installed app). Resume that live session on the same steps a password
    // sign-in reaches; without a session the sign-in form stays.
    if (readQuery('step') === JOIN_STEP && supabase) {
      let cancelled = false;
      setSubmitting(true);
      void (async () => {
        try {
          const { data } = await supabase.auth.getUser();
          if (cancelled) {
            return; // StrictMode's first run: the second run resumes, so the parameter must stay until then.
          }
          // Read once, then drop it from the URL: Back from the app must not
          // land here again and bounce forward (the step re-resolves on mount).
          dropQuery('step');
          if (data.user) {
            await continueAfterAuth(supabase, data.user.id, data.user.email);
          }
        } catch {
          // No session or no network: the sign-in form stays.
        } finally {
          if (!cancelled) {
            setSubmitting(false);
          }
        }
      })();
      return () => {
        cancelled = true;
      };
    }
    return undefined;
    // Mount-only: continueAfterAuth reads the state of this first render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  /**
   * After a live session exists, count the USABLE businesses (owned or ACTIVE
   * membership — the resolver's set; a pending invite makes a business row
   * visible without making it usable):
   *  - 2+ and the remembered choice (`samaroh_business`, cleared at sign-out)
   *    is not one of them → Choose a business (`/business/choose`);
   *  - 1, or 2+ with a usable remembered choice → the app;
   *  - 1+ with pending invitations → first the invitations step (Accept &
   *    join opens that business; Not now continues as above);
   *  - 0 → pending invitations (join step), else business setup.
   * Arriving from guest mode's Create new business with 1+ goes straight to
   * the create page instead. A failed lookup shows the list error with
   * Retry rather than guessing (it must not offer setup to an account that
   * already has businesses).
   */
  async function continueAfterAuth(client: SupabaseClient, uid: string, authEmail?: string | null) {
    // The account's own email (the server's, not the typed field) matches invitations.
    const accountEmail = authEmail ?? email;
    accountEmailRef.current = accountEmail;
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
    if (usable.length > 0) {
      usableRef.current = usable;
      const waiting = await fetchPendingInvites(client, {
        userId: uid,
        email: accountEmail,
        usableBusinessIds: usable.map((u) => u.business.id),
      });
      if (waiting.length > 0) {
        setInvites(waiting);
        setStep('invites');
        return;
      }
      enterApp(usable);
      return;
    }
    const pending = await fetchPendingInvites(client, { userId: uid, email: accountEmail });
    if (pending.length > 0) {
      setInvites(pending);
      setStep('join');
      return;
    }
    setSetupForGuest(false);
    setStep('setup');
  }

  /** Into the app for an account with 1+ usable businesses (picker first for 2+ with nothing usable remembered). */
  function enterApp(usable: readonly UsableBusiness[]) {
    if (usable.length >= 2) {
      const remembered = readActiveBusinessCookie();
      if (!remembered || !usable.some((u) => u.business.id === remembered)) {
        router.push(CHOOSE_BUSINESS_ROUTE);
        return;
      }
    }
    goToApp();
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
    let leaving = false;
    try {
      if (!(await acceptInvite(supabase, invite, userId))) {
        setNotice({ severity: 'error', text: t('onboarding.join.accept_failed') });
        return;
      }
      leaving = true;
      if (step === 'invites') {
        // The account already had a business: open the one just joined.
        setActiveBusiness(invite.business_id, `/${locale}`);
      } else {
        goToApp();
      }
    } finally {
      if (!leaving) {
        setSubmitting(false);
      }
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
      setInvites(
        await fetchPendingInvites(supabase, {
          userId: userId ?? '',
          email: accountEmailRef.current,
          usableBusinessIds: usableRef.current.map((u) => u.business.id),
        }),
      );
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
        await continueAfterAuth(supabase, data.user.id, data.user.email);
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
      await continueAfterAuth(supabase, data.session.user.id, data.session.user.email);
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
      await continueAfterAuth(supabase, userId, accountEmailRef.current || null);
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
          ) : step === 'join' || step === 'invites' ? (
            <Stack spacing={2}>
              <Typography variant="h5" component="h1" color="primary" textAlign="center">
                {t('common.app_name')}
              </Typography>
              <Typography variant="h6" component="h2" textAlign="center">
                {t('onboarding.join.title')}
              </Typography>
              {step === 'invites' && (
                <Typography variant="body2" color="text.secondary" textAlign="center">
                  {t('business.invites.sign_in_subtitle')}
                </Typography>
              )}

              {notice && <Alert severity={notice.severity}>{notice.text}</Alert>}

              {invites.length === 0 && <Alert severity="info">{t('onboarding.join.empty')}</Alert>}
              {invites.map((invite) => (
                <Card key={invite.id} variant="outlined">
                  <CardContent>
                    <Stack spacing={1}>
                      {/* Without a business name, "Invited as …" alone (not the
                          invitee's own name twice). */}
                      <Typography variant="subtitle1">
                        {invite.businessName ?? t('onboarding.join.invited_as', { name: invite.display_name })}
                      </Typography>
                      {invite.businessName && (
                        <Typography variant="body2" color="text.secondary">
                          {t('onboarding.join.invited_as', { name: invite.display_name })}
                        </Typography>
                      )}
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
              {step === 'invites' ? (
                <>
                  <Button variant="outlined" onClick={() => enterApp(usableRef.current)} disabled={submitting}>
                    {t('business.invites.not_now')}
                  </Button>
                  <Button variant="text" onClick={handleRefreshInvites} disabled={submitting}>
                    {t('onboarding.join.refresh')}
                  </Button>
                </>
              ) : (
                <>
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
                  {/* The way out without joining: the app root brings an invite-only
                      account back to this step (landing.ts), which sits outside the
                      app shell. Not now opens the shell (Booking's no-business state),
                      where the Menu identity row signs out (sign-out lives only there,
                      shared files-tab-design D15). */}
                  <Button variant="text" onClick={() => router.push(HOME_ROUTE)} disabled={submitting}>
                    {t('business.invites.not_now')}
                  </Button>
                </>
              )}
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
