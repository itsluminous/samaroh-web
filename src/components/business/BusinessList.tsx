'use client';

/**
 * The ONE business list (Option B, owner pick 2026-11-30), shared by the
 * title-bar switcher (dialog / phone drawer) and the first-sign-in picker
 * (full page): usable businesses in the resolver's order (owned first, then
 * by name), two-line rows so long names wrap instead of clipping, the role on
 * the second line, the current business marked (tint, check, "· Current",
 * `aria-current`), and Create new business as a separate row the caller
 * places LAST (the switcher pins it as the footer).
 */
import AddIcon from '@mui/icons-material/Add';
import CheckIcon from '@mui/icons-material/Check';
import Avatar from '@mui/material/Avatar';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemAvatar from '@mui/material/ListItemAvatar';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import { alpha, type Theme } from '@mui/material/styles';
import { useTranslations } from 'next-intl';
import { businessInitials, type UsableBusiness } from '@/lib/business/activeBusiness';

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
