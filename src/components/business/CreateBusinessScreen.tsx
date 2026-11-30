'use client';

/**
 * Create new business (multi-business, Option B) at `/business/new`, reached
 * from the switcher's pinned footer and the first-sign-in picker's last row.
 * The same create-business form as the sign-in setup step
 * (`CreateBusinessForm`, `onboarding.create.*` strings). On success the new
 * business becomes the remembered one (`samaroh_business`) and the app fully
 * reloads into it. Guest mode cannot own a second business: it shows the
 * create-needs-account notice and a way to sign in instead.
 */
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import CircularProgress from '@mui/material/CircularProgress';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import CreateBusinessForm from '@/components/business/CreateBusinessForm';
import { useRouter } from '@/i18n/navigation';
import {
  listUsableBusinesses,
  readTabBusiness,
  rememberActiveBusiness,
  setActiveBusiness,
} from '@/lib/business/activeBusiness';
import { SIGN_IN_TO_CREATE_ROUTE } from '@/lib/business/routes';
import { isGuestMode } from '@/lib/guest/guest';
import { createRemoteClient } from '@/lib/supabase/client';

type Who =
  | { kind: 'loading' }
  | { kind: 'account'; userId: string; email: string }
  /** `canSignIn` false: guest mode on a build without Supabase, where sign-in cannot work. */
  | { kind: 'needs_account'; canSignIn: boolean }
  | { kind: 'not_configured' };

export default function CreateBusinessScreen() {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  // Always the real client: a business is created on the server (RLS owner id).
  const supabase = useMemo(() => createRemoteClient(), []);
  const [who, setWho] = useState<Who>({ kind: 'loading' });

  useEffect(() => {
    if (!supabase) {
      setWho(isGuestMode() ? { kind: 'needs_account', canSignIn: false } : { kind: 'not_configured' });
      return;
    }
    let cancelled = false;
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (cancelled) {
          return;
        }
        const user = data.session?.user;
        setWho(
          user
            ? { kind: 'account', userId: user.id, email: user.email ?? '' }
            : { kind: 'needs_account', canSignIn: true },
        );
      })
      .catch(() => {
        if (!cancelled) {
          setWho({ kind: 'needs_account', canSignIn: true });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  // Back to the app root, which lands in the business that is open (or asks,
  // after a first sign-in) — never `history.back()`, which can leave the app
  // or return to a sign-in page the user has already passed.
  // Cancel stays in the business this tab was on: re-point the device memory
  // at it first, so the root lands in that business's first visible section
  // even if another tab switched meanwhile (validated as always).
  const cancel = async () => {
    const tabBusiness = readTabBusiness();
    if (tabBusiness && supabase && who.kind === 'account') {
      // Only a business the account can still use; a stale tab memory must
      // never overwrite a valid device memory.
      const { usable } = await listUsableBusinesses(supabase, who.userId).catch(() => ({ usable: [] }));
      if (usable.some((u) => u.business.id === tabBusiness)) {
        rememberActiveBusiness(tabBusiness);
      }
    }
    router.replace('/');
  };

  const cancelButton = (
    <Button variant="text" onClick={() => void cancel()}>
      {t('common.action.cancel')}
    </Button>
  );

  return (
    <Box sx={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', p: 2 }}>
      <Card sx={{ width: '100%', maxWidth: 400 }}>
        <CardContent>
          <Stack spacing={2}>
            <Typography variant="h5" component="h1" color="primary" textAlign="center">
              {t('business.switcher.create')}
            </Typography>
            {who.kind === 'loading' ? (
              <Box sx={{ display: 'flex', justifyContent: 'center', py: 2 }}>
                <CircularProgress aria-label={t('common.state.loading')} />
              </Box>
            ) : who.kind === 'account' ? (
              <CreateBusinessForm
                mode="account"
                supabase={supabase}
                owner={{ userId: who.userId, email: who.email }}
                onCreated={(businessId) => setActiveBusiness(businessId, `/${locale}`)}
              >
                {cancelButton}
              </CreateBusinessForm>
            ) : who.kind === 'needs_account' ? (
              <>
                <Alert severity="info">{t('business.switcher.create_needs_account')}</Alert>
                {who.canSignIn ? (
                  <Button variant="contained" onClick={() => router.push(SIGN_IN_TO_CREATE_ROUTE)}>
                    {t('auth.sign_in.submit')}
                  </Button>
                ) : (
                  <Alert severity="warning">{t('auth.sign_in.not_configured')}</Alert>
                )}
                {cancelButton}
              </>
            ) : (
              <>
                <Alert severity="warning">{t('auth.sign_in.not_configured')}</Alert>
                {cancelButton}
              </>
            )}
          </Stack>
        </CardContent>
      </Card>
    </Box>
  );
}
