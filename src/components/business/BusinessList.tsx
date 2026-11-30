'use client';

/**
 * The ONE business list (Option B, owner pick 2026-11-30), shared by the
 * title-bar switcher (dialog / phone drawer) and the first-sign-in picker
 * (full page): usable businesses in the resolver's order (owned first, then
 * by name), two-line rows so long names wrap instead of clipping, the role on
 * the second line, the current business marked (tint, check, "· Current",
 * `aria-current`), pending invitations as their own section after them
 * (`InvitationRows`), and Create new business as a separate row the caller
 * places LAST (the switcher pins it as the footer).
 */
import AddIcon from '@mui/icons-material/Add';
import CheckIcon from '@mui/icons-material/Check';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import Avatar from '@mui/material/Avatar';
import Button from '@mui/material/Button';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemAvatar from '@mui/material/ListItemAvatar';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import ListSubheader from '@mui/material/ListSubheader';
import { alpha, type Theme } from '@mui/material/styles';
import { useTranslations } from 'next-intl';
import { businessInitials, type UsableBusiness } from '@/lib/business/activeBusiness';
import type { PendingInvite } from '@/lib/business/invitations';

/** Primary-container-like tint for the non-current avatars (no M3 container token in the web theme). */
function containerTint(theme: Theme): string {
  const vars = (theme as Theme & { vars?: { palette: { primary: { mainChannel: string } } } }).vars;
  return vars ? `rgba(${vars.palette.primary.mainChannel} / 0.16)` : alpha(theme.palette.primary.main, 0.16);
}

export interface BusinessRowsProps {
  businesses: readonly UsableBusiness[];
  /** Marked as current; null on the first-sign-in picker (nothing open yet). */
  currentId: string | null;
  onSelect: (business: UsableBusiness) => void;
  disabled?: boolean;
}

export function BusinessRows({ businesses, currentId, onSelect, disabled }: BusinessRowsProps) {
  const t = useTranslations();
  return (
    <List disablePadding data-testid="business-list">
      {businesses.map((u) => {
        const current = u.business.id === currentId;
        const role = u.isOwner ? t('menu.members.owner_badge') : t('business.role.member');
        return (
          <ListItem key={u.business.id} disablePadding>
            <ListItemButton
              selected={current}
              aria-current={current ? 'true' : undefined}
              onClick={() => onSelect(u)}
              disabled={disabled}
              sx={{ px: 3, py: 1, minHeight: 64, gap: 1 }}
            >
              <ListItemAvatar sx={{ minWidth: 0, mr: 1 }}>
                <Avatar
                  aria-hidden
                  sx={(theme) => ({
                    width: 40,
                    height: 40,
                    fontSize: 15,
                    fontWeight: 500,
                    bgcolor: current ? 'primary.main' : containerTint(theme),
                    color: current ? 'primary.contrastText' : 'primary.main',
                  })}
                >
                  {businessInitials(u.business.name)}
                </Avatar>
              </ListItemAvatar>
              <ListItemText
                primary={u.business.name}
                secondary={current ? t('business.switcher.role_current', { role }) : role}
                // Wrap long (Devanagari) names onto more lines instead of clipping.
                primaryTypographyProps={{ sx: { whiteSpace: 'normal', overflowWrap: 'anywhere' } }}
              />
              {current ? <CheckIcon color="primary" aria-hidden sx={{ flexShrink: 0 }} /> : null}
            </ListItemButton>
          </ListItem>
        );
      })}
    </List>
  );
}

export function CreateBusinessRow({ onCreate, disabled }: { onCreate: () => void; disabled?: boolean }) {
  const t = useTranslations();
  return (
    <ListItemButton
      onClick={onCreate}
      disabled={disabled}
      data-testid="create-business-row"
      sx={{ px: 3, py: 1, minHeight: 56, color: 'primary.main', flexGrow: 0 }}
    >
      <ListItemIcon sx={{ color: 'inherit', minWidth: 0, mr: 2 }}>
        <AddIcon />
      </ListItemIcon>
      <ListItemText
        primary={t('business.switcher.create')}
        primaryTypographyProps={{ sx: { fontWeight: 600, whiteSpace: 'normal' } }}
      />
    </ListItemButton>
  );
}

export interface InvitationRowsProps {
  invites: readonly PendingInvite[];
  onAccept: (invite: PendingInvite) => void;
  /** The invitation being accepted (its button shows the loading label). */
  acceptingId: string | null;
  /** The invitation whose last accept failed (shows onboarding.join.accept_failed). */
  failedId: string | null;
  disabled?: boolean;
}

/**
 * Pending invitations as a section (owner decision 2026-12-01): header
 * `business.invites.title`, one two-line row per invitation (business name,
 * "Invited as …") with an Accept & join button. Renders nothing without
 * invitations. Callers place it AFTER the businesses and BEFORE Create new
 * business, which stays last.
 */
export function InvitationRows({ invites, onAccept, acceptingId, failedId, disabled }: InvitationRowsProps) {
  const t = useTranslations();
  if (invites.length === 0) {
    return null;
  }
  return (
    <List
      disablePadding
      data-testid="invitation-list"
      subheader={
        <ListSubheader disableSticky sx={{ px: 3, lineHeight: '36px', bgcolor: 'transparent' }}>
          {t('business.invites.title')}
        </ListSubheader>
      }
    >
      {invites.map((invite) => (
        <ListItem key={invite.id} sx={{ px: 3, py: 1, gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
          <ListItemIcon sx={{ minWidth: 0, mr: 2, color: 'text.secondary' }}>
            <MailOutlineIcon aria-hidden />
          </ListItemIcon>
          <ListItemText
            sx={{ flex: '1 1 160px', minWidth: 0 }}
            // Without a business name (pre-004 server) the invitee's own name
            // alone would read "Ravi / Invited as Ravi": show "Invited as …" once.
            primary={invite.businessName ?? t('onboarding.join.invited_as', { name: invite.display_name })}
            secondary={
              failedId === invite.id
                ? t('onboarding.join.accept_failed')
                : invite.businessName
                  ? t('onboarding.join.invited_as', { name: invite.display_name })
                  : null
            }
            primaryTypographyProps={{ sx: { whiteSpace: 'normal', overflowWrap: 'anywhere' } }}
            secondaryTypographyProps={failedId === invite.id ? { color: 'error', role: 'alert' } : undefined}
          />
          <Button
            variant="outlined"
            size="small"
            onClick={() => onAccept(invite)}
            disabled={disabled || acceptingId !== null}
            sx={{ flexShrink: 0 }}
          >
            {acceptingId === invite.id ? t('common.state.loading') : t('onboarding.join.accept')}
          </Button>
        </ListItem>
      ))}
    </List>
  );
}
