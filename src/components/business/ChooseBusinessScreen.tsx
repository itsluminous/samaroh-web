'use client';

/**
 * "Choose a business" (multi-business, Option B): the first-sign-in step for
 * an account with 2+ usable businesses and no usable remembered choice. The
 * same list as the title-bar switcher, as a full page, with Create new
 * business last. Nothing is marked current (nothing is open yet). Picking one
 * remembers it (`samaroh_business`) and fully reloads to the locale root,
 * which lands on that business's first visible section.
 */
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CircularProgress from '@mui/material/CircularProgress';
import Divider from '@mui/material/Divider';
import Typography from '@mui/material/Typography';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { BusinessRows, CreateBusinessRow, InvitationRows } from '@/components/business/BusinessList';
import { useRouter } from '@/i18n/navigation';
import { isLoadFailure, useActiveBusiness } from '@/lib/business/BusinessProvider';
import { setActiveBusiness, type UsableBusiness } from '@/lib/business/activeBusiness';
import type { PendingInvite } from '@/lib/business/invitations';
import { CREATE_BUSINESS_ROUTE } from '@/lib/business/routes';
import { useInvitations } from '@/lib/business/useInvitations';

export default function ChooseBusinessScreen() {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const { usable, loading, error, refresh } = useActiveBusiness();
  const [choosing, setChoosing] = useState(false);
  // Also reached from the app root (Google return, installed app), so pending
  // invitations are offered here too.
  const invitations = useInvitations(true);

  const acceptInvitation = async (invite: PendingInvite) => {
    if (await invitations.accept(invite)) {
      setChoosing(true);
      setActiveBusiness(invite.business_id, `/${locale}`);
    }
  };

  const choose = (u: UsableBusiness) => {
    setChoosing(true);
    setActiveBusiness(u.business.id, `/${locale}`);
  };

  return (
    <Box sx={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', p: 2 }}>
      <Card sx={{ width: '100%', maxWidth: 440, py: 2 }}>
        <Box sx={{ px: 3, pb: 1 }}>
          <Typography variant="h5" component="h1">
            {t('business.picker.title')}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {t('business.picker.subtitle')}
          </Typography>
        </Box>
        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
            <CircularProgress aria-label={t('common.state.loading')} />
          </Box>
        ) : (
          <>
            {usable.length === 0 && isLoadFailure(error) ? (
              <Box sx={{ px: 3, py: 1 }}>
                <Alert
                  severity="error"
                  action={
                    <Button color="inherit" size="small" onClick={refresh}>
                      {t('common.action.retry')}
                    </Button>
                  }
                >
                  {t('business.list.load_error')}
                </Alert>
              </Box>
            ) : null}
            <BusinessRows businesses={usable} currentId={null} onSelect={choose} disabled={choosing || invitations.acceptingId !== null} />
            <InvitationRows
              invites={invitations.invites}
              onAccept={(invite) => void acceptInvitation(invite)}
              acceptingId={invitations.acceptingId}
              failedId={invitations.failedId}
              disabled={choosing}
            />
          </>
        )}
        {/* Always last, also while the list loads or failed to load. */}
        <Divider sx={{ mt: 0.5 }} />
        <CreateBusinessRow onCreate={() => router.push(CREATE_BUSINESS_ROUTE)} disabled={choosing || invitations.acceptingId !== null} />
      </Card>
    </Box>
  );
}
