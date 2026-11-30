'use client';

/**
 * Title-bar business switcher (Option B, owner pick 2026-11-30): the business
 * name in the AppShell bar is a button with a small ▾; it opens a MUI Dialog
 * (a bottom Drawer on phone widths) titled Switch business with every usable
 * business (resolver order: owned first, then by name), the current one
 * marked, pending invitations under Invitations (Accept & join opens that
 * business), and Create new business pinned as the footer — always last, so
 * a one-business account sees its business plus Create new business.
 *
 * Picking another business calls the resolver's setter (cookie + full
 * reload to the locale root, which lands on that business's first visible
 * section). Picking the current one just closes. Guest mode keeps one
 * on-device business: Create opens sign-in with the create-needs-account
 * notice (`?intent=create_business`, read by SignInForm).
 */
import ArrowDropDownIcon from '@mui/icons-material/ArrowDropDown';
import CloseIcon from '@mui/icons-material/Close';
import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import Dialog from '@mui/material/Dialog';
import Divider from '@mui/material/Divider';
import Drawer from '@mui/material/Drawer';
import IconButton from '@mui/material/IconButton';
import Snackbar from '@mui/material/Snackbar';
import { useTheme } from '@mui/material/styles';
import Typography from '@mui/material/Typography';
import useMediaQuery from '@mui/material/useMediaQuery';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useState } from 'react';
import { BusinessRows, CreateBusinessRow, InvitationRows } from '@/components/business/BusinessList';
import { useRouter } from '@/i18n/navigation';
import type { Business } from '@/lib/booking/types';
import { useActiveBusiness } from '@/lib/business/BusinessProvider';
import {
  readActiveBusinessCookie,
  rememberActiveBusiness,
  setActiveBusiness,
  type UsableBusiness,
} from '@/lib/business/activeBusiness';
import type { PendingInvite } from '@/lib/business/invitations';
import { CREATE_BUSINESS_ROUTE, SIGN_IN_TO_CREATE_ROUTE } from '@/lib/business/routes';
import { useInvitations } from '@/lib/business/useInvitations';
import { isGuestMode } from '@/lib/guest/guest';
import { useFitText } from '@/lib/hooks/useFitText';

/** Session flag: the switch just made, so the reloaded page confirms it once. */
export const SWITCHED_FLAG = 'samaroh.business.switched';

/** Remembers the switch (for the confirmation after the reload), then switches. */
export function switchToBusiness(businessId: string, locale: string): void {
  try {
    window.sessionStorage.setItem(SWITCHED_FLAG, businessId);
  } catch {
    // storage unavailable (private mode): no confirmation, the switch still happens
  }
  setActiveBusiness(businessId, `/${locale}`);
}

export interface BusinessSwitcherProps {
  /** The active business (AppShell's membership) — its name is the button. */
  business: Business;
  /** Visible name (the business name, or the app name when it is blank). */
  title: string;
  /** Owner (or co-owner) of the active business — its row's role label. */
  isOwner: boolean;
}

export default function BusinessSwitcher({ business, title, isOwner }: BusinessSwitcherProps) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  // Same resolution as the bar's business (one BusinessProvider). A failed
  // re-resolution keeps the last good list, so there is no error state here.
  const { usable } = useActiveBusiness();
  const [open, setOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [switchedName, setSwitchedName] = useState<string | null>(null);
  // Read after mount so server and client renders match (GuestBanner pattern).
  const [guest, setGuest] = useState(false);
  // Pending invitations, loaded each time the switcher opens (owner decision
  // 2026-12-01); accepting one opens that business like a switch.
  const invitations = useInvitations(open);
  const titleId = useId();
  const fitRef = useFitText<HTMLSpanElement>(title);

  useEffect(() => {
    setGuest(isGuestMode());
  }, []);

  // One-shot "Switched to …" after the reload a switch caused.
  useEffect(() => {
    let flagged: string | null = null;
    try {
      flagged = window.sessionStorage.getItem(SWITCHED_FLAG);
      if (flagged !== null) {
        window.sessionStorage.removeItem(SWITCHED_FLAG);
      }
    } catch {
      flagged = null;
    }
    if (flagged === business.id) {
      setSwitchedName(business.name);
    }
    // Only the business this page loaded into is confirmed; a later rename is not a switch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The list always contains the business shown in the bar (it came from the
  // same resolution; this only guards a list that has not arrived).
  const list: UsableBusiness[] = usable.some((u) => u.business.id === business.id)
    ? usable
    : [{ business, owns: isOwner, isOwner, member: null }, ...usable];

  const close = () => {
    if (!switching) {
      setOpen(false);
    }
  };

  const select = (u: UsableBusiness) => {
    if (u.business.id === business.id) {
      // Staying put is a choice too: if another tab moved the device's
      // remembered business, point it back here (no reload needed).
      if (readActiveBusinessCookie() !== u.business.id) {
        rememberActiveBusiness(u.business.id);
      }
      setOpen(false);
      return;
    }
    setSwitching(true);
    switchToBusiness(u.business.id, locale);
  };

  const acceptInvitation = async (invite: PendingInvite) => {
    if (await invitations.accept(invite)) {
      setSwitching(true);
      switchToBusiness(invite.business_id, locale);
    }
  };

  const create = () => {
    setOpen(false);
    router.push(guest ? SIGN_IN_TO_CREATE_ROUTE : CREATE_BUSINESS_ROUTE);
  };

  const panel = (
    <Box sx={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: '1 1 auto' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, pl: 3, pr: 1.5, pt: 2, pb: 1 }}>
        <Typography id={titleId} variant="h6" component="h2" sx={{ flex: 1, minWidth: 0 }}>
          {t('business.switcher.title')}
        </Typography>
        <IconButton aria-label={t('common.action.close')} onClick={close} disabled={switching}>
          <CloseIcon />
        </IconButton>
      </Box>
      <Box sx={{ overflowY: 'auto', flex: '1 1 auto', minHeight: 0 }}>
        <BusinessRows businesses={list} currentId={business.id} onSelect={select} disabled={switching || invitations.acceptingId !== null} />
        <InvitationRows
          invites={invitations.invites}
          onAccept={(invite) => void acceptInvitation(invite)}
          acceptingId={invitations.acceptingId}
          failedId={invitations.failedId}
          disabled={switching}
        />
      </Box>
      {/* Pinned footer: always last, always visible however long the list. */}
      <Divider />
      <Box sx={{ py: 0.5 }}>
        <CreateBusinessRow onCreate={create} disabled={switching || invitations.acceptingId !== null} />
      </Box>
    </Box>
  );

  return (
    <>
      <ButtonBase
        onClick={() => setOpen(true)}
        aria-label={t('business.switcher.open', { business: title })}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-testid="business-switcher-button"
        sx={{
          maxWidth: '100%',
          minWidth: 0,
          justifyContent: 'flex-start',
          font: 'inherit',
          letterSpacing: 'inherit',
          color: 'inherit',
          borderRadius: '8px',
          px: 0.5,
          mx: -0.5,
          py: 0.25,
          '&:hover': { bgcolor: 'action.hover' },
          '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main' },
        }}
      >
        <Box
          component="span"
          ref={fitRef}
          data-fit-text=""
          sx={{ minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
        >
          {title}
        </Box>
        <ArrowDropDownIcon aria-hidden sx={{ flexShrink: 0, fontSize: 20 }} />
      </ButtonBase>

      {phone ? (
        <Drawer
          anchor="bottom"
          open={open}
          onClose={close}
          // A temporary Drawer sits at zIndex.drawer, below the AppBar
          // (drawer + 1): lift it to the modal layer so its backdrop covers
          // the title bar like the desktop Dialog does.
          sx={{ zIndex: (theme) => theme.zIndex.modal }}
          PaperProps={{
            role: 'dialog',
            'aria-modal': true,
            'aria-labelledby': titleId,
            sx: {
              maxHeight: '85vh',
              borderTopLeftRadius: 16,
              borderTopRightRadius: 16,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              pb: 1,
            },
          }}
        >
          {panel}
        </Drawer>
      ) : (
        <Dialog
          open={open}
          onClose={close}
          fullWidth
          maxWidth="xs"
          aria-labelledby={titleId}
          PaperProps={{ sx: { display: 'flex', flexDirection: 'column', overflow: 'hidden', pb: 1 } }}
        >
          {panel}
        </Dialog>
      )}

      <Snackbar
        open={switchedName !== null}
        autoHideDuration={4000}
        onClose={() => setSwitchedName(null)}
        message={switchedName !== null ? t('business.switcher.switched', { business: switchedName }) : ''}
      />
    </>
  );
}
