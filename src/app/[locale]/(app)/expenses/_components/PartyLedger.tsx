'use client';

import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import EditIcon from '@mui/icons-material/Edit';
import EventIcon from '@mui/icons-material/Event';
import Alert from '@mui/material/Alert';
import Avatar from '@mui/material/Avatar';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import IconButton from '@mui/material/IconButton';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemButton from '@mui/material/ListItemButton';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from '@/i18n/navigation';
import { computeLedger, computeNetBalance, type ExpenseDirection } from '@/lib/expenses/ledger';
import MaskedAmount, { maskAmount } from '@/components/MaskedAmount';
import MetadataText from '@/components/MetadataText';
import { formatAmount } from '@/lib/format/amount';
import { useAppFormatter } from '@/lib/format/useAppFormatter';
import { useMembership } from '@/lib/permissions/useMembership';
import { partyInitials, toLedgerEntry } from '../_lib/view';
import {
  fetchLinkedBookings,
  fetchParty,
  fetchPartyExpenses,
  PARTY_DELETED_NOTICE_KEY,
  updatePartyBusinessRelated,
  type ExpenseRecord,
  type LinkedBooking,
  type PartyRecord,
} from '../_lib/queries';
import BusinessRelatedPill from './BusinessRelatedPill';
import EditPartyDialog from './EditPartyDialog';
import EntryDialog from './EntryDialog';
import FitButtonRow, { FitButtonLabel } from '@/app/[locale]/(app)/menu/_components/FitButtonRow';

/**
 * Person ledger (spec §4.2): running balance newest-first, balance-after
 * chips, attachment chips with pending badge, big gave/got bottom buttons.
 */
export default function PartyLedger({ partyId }: { partyId: string }) {
  const t = useTranslations('expenses');
  const tCommon = useTranslations('common');
  const format = useAppFormatter();
  const router = useRouter();
  const {
    supabase,
    business,
    isOwner,
    permissions,
    loading: businessLoading,
    error: businessError,
  } = useMembership();
  const businessId = business?.id ?? null;
  const businessName = business?.name ?? null;
  // Write affordances are HIDDEN (not disabled) without the permission (§3);
  // owners get every action implicitly via useMembership.
  const canCreate = isOwner || permissions.expenses.create;
  const canEdit = isOwner || permissions.expenses.edit;
  const canDelete = isOwner || permissions.expenses.delete;
  const canManageParties = isOwner || permissions.expenses.manage_parties;
  // expenses.view_amounts (absent = true): false masks the net balance,
  // running-balance chips and entry amounts as ₹•••.
  const showAmounts = isOwner || permissions.expenses.view_amounts;
  // booking.view gates "Show event" (contract §3): without it the control is
  // NOT rendered — an action a member cannot take is hidden, not disabled.
  const canViewBooking = isOwner || permissions.booking.view;

  const [party, setParty] = useState<PartyRecord | null>(null);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  // Live bookings behind the booking_id links (entries + the event party's own).
  const [linkedBookings, setLinkedBookings] = useState<Record<string, LinkedBooking>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [dialogDirection, setDialogDirection] = useState<ExpenseDirection>('paid');
  const [dialogEntry, setDialogEntry] = useState<ExpenseRecord | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  const reload = useCallback(async () => {
    if (!supabase) {
      return;
    }
    setLoadError(false);
    try {
      const [partyRow, expenseRows] = await Promise.all([
        fetchParty(supabase, partyId),
        fetchPartyExpenses(supabase, partyId),
      ]);
      setParty(partyRow);
      setExpenses(expenseRows);
      setLinkedBookings(
        await fetchLinkedBookings(
          supabase,
          [partyRow?.booking_id ?? null, ...expenseRows.map((e) => e.booking_id)].filter(
            (id): id is string => typeof id === 'string',
          ),
        ),
      );
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [supabase, partyId]);

  useEffect(() => {
    if (businessLoading) {
      return;
    }
    if (!supabase || !businessId) {
      setLoading(false);
      return;
    }
    void reload();
  }, [businessLoading, supabase, businessId, reload]);

  const ledgerRows = useMemo(() => {
    const byId = new Map(expenses.map((e) => [e.id, e]));
    return computeLedger(expenses.map(toLedgerEntry)).map((row) => ({
      ...row,
      record: byId.get(row.entry.id)!,
    }));
  }, [expenses]);

  const netBalance = useMemo(() => computeNetBalance(expenses.map(toLedgerEntry)), [expenses]);

  const openAdd = (direction: ExpenseDirection) => {
    setDialogDirection(direction);
    setDialogEntry(null);
    setDialogOpen(true);
  };

  /** Flips business/personal on the party — optimistic, reverted on failure. */
  const handleBusinessRelatedChange = async (next: boolean) => {
    if (!supabase || !party || party.business_related === next) {
      return;
    }
    const previous = party;
    setParty({ ...party, business_related: next });
    try {
      await updatePartyBusinessRelated(supabase, party, next);
    } catch {
      setParty(previous);
      setLoadError(true);
    }
  };

  const openEdit = (record: ExpenseRecord) => {
    setDialogDirection(record.direction);
    setDialogEntry(record);
    setDialogOpen(true);
  };

  /**
   * "Show event" (contract §3): the live booking behind a `booking_id`, or
   * null when the member lacks booking.view / the booking is unresolvable
   * (tombstoned, not pulled yet) — the control is then omitted. Never a raw id.
   */
  const showEventTarget = (bookingId: string | null): string | null => {
    if (!bookingId || !canViewBooking) {
      return null;
    }
    return linkedBookings[bookingId]?.id ?? null;
  };

  /** Opens the booking's detail drawer on the Booking page (calendar jumps to its month). */
  const openBooking = (bookingId: string) => router.push(`/booking?open=${bookingId}`);

  const showEventChip = (bookingId: string, testId: string) => (
    // An ACTION chip (small, outlined), not MetadataText — ui-conventions §1.
    <Chip
      size="small"
      variant="outlined"
      color="primary"
      icon={<EventIcon />}
      data-testid={testId}
      data-show-event
      clickable
      label={t('ledger.show_event')}
      onClick={(event) => {
        // The row itself is the edit affordance.
        event.stopPropagation();
        openBooking(bookingId);
      }}
    />
  );

  if (businessLoading || loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', mt: 8 }}>
        <CircularProgress aria-label={tCommon('state.loading')} />
      </Box>
    );
  }

  if (businessError || !businessId) {
    return <Alert severity="warning">{t('state.no_business')}</Alert>;
  }

  if (loadError || !party) {
    return <Alert severity="error">{t('error.load_failed')}</Alert>;
  }

  const partyEventTarget = showEventTarget(party.booking_id);

  return (
    <Box sx={{ pb: 12 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 1 }}>
        <IconButton aria-label={t('ledger.back')} onClick={() => router.push('/expenses')}>
          <ArrowBackIcon />
        </IconButton>
        <Avatar>{partyInitials(party.name)}</Avatar>
        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
          <Typography variant="h6" noWrap>
            {party.name}
          </Typography>
          {!party.business_related && (
            <Box sx={{ mt: 0.25 }}>
              <Chip size="small" variant="outlined" label={t('party.personal_tag')} />
            </Box>
          )}
          {party.phone && (
            <Typography variant="body2" color="text.secondary">
              {party.phone}
            </Typography>
          )}
        </Box>
        <Box sx={{ textAlign: 'right' }}>
          <Typography
            variant="h6"
            color={netBalance > 0 ? 'error.main' : netBalance < 0 ? 'success.main' : 'text.secondary'}
          >
            {showAmounts ? formatAmount(Math.abs(netBalance)) : <MaskedAmount />}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {netBalance > 0
              ? t('ledger.net_you_get')
              : netBalance < 0
                ? t('ledger.net_you_give')
                : t('ledger.settled')}
          </Typography>
        </Box>
        {canManageParties ? (
          <IconButton aria-label={t('party.edit_title')} onClick={() => setEditOpen(true)}>
            <EditIcon />
          </IconButton>
        ) : null}
      </Box>

      {/* Event party (parties.booking_id, contract §3): "Show event" once in the
          header, on its own line under the name so a phone-width header never
          truncates the action label. */}
      {partyEventTarget ? (
        <Box sx={{ mb: 1, ml: 7 }}>{showEventChip(partyEventTarget, 'party-show-event')}</Box>
      ) : null}

      <Box sx={{ mb: 2, ml: 7 }}>
        <BusinessRelatedPill
          value={party.business_related}
          businessName={businessName ?? ''}
          disabled={!canManageParties}
          onChange={(next) => void handleBusinessRelatedChange(next)}
        />
      </Box>

      {ledgerRows.length === 0 ? (
        <Typography color="text.secondary" sx={{ textAlign: 'center', mt: 6 }}>
          {t('ledger.empty')}
        </Typography>
      ) : (
        <List disablePadding>
          {ledgerRows.map(({ record, balanceAfter }) => {
            const eventTarget = showEventTarget(record.booking_id);
            const rowContent = (
              <>
              <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                <MetadataText component="div">
                  {format.dateTime(new Date(`${record.expense_date}T00:00:00`), {
                    dateStyle: 'medium',
                  })}
                </MetadataText>
                {record.notes && (
                  <Typography variant="body2" sx={{ mt: 0.5 }}>
                    {record.notes}
                  </Typography>
                )}
                {eventTarget ? (
                  <Box sx={{ mt: 0.5 }}>{showEventChip(eventTarget, 'entry-show-event')}</Box>
                ) : null}
                {record.expense_attachments.length > 0 && (
                  <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 0.5 }}>
                    {record.expense_attachments.map((attachment) =>
                      // Drive holds the file (authoritative store, schema §expense_attachments):
                      // an uploaded chip is a plain link into the user's own Drive — the
                      // browser session of the owning Google account authorizes the view.
                      // A pending chip (no drive_file_id yet — includes ALL guest-mode
                      // attachments, which are metadata-only in the local store) has no
                      // file anywhere to open, so it renders disabled with an explainer.
                      attachment.drive_file_id === null ? (
                        <Tooltip key={attachment.id} title={t('entry.attachment_not_uploaded')}>
                          {/* span: disabled elements fire no events for the tooltip */}
                          <span>
                            <Chip
                              size="small"
                              icon={<AttachFileIcon />}
                              variant="outlined"
                              color="warning"
                              disabled
                              label={`${attachment.file_name} — ${t('entry.attachment_pending')}`}
                            />
                          </span>
                        </Tooltip>
                      ) : (
                        <Tooltip key={attachment.id} title={t('entry.attachment_open_drive')}>
                          <Chip
                            size="small"
                            icon={<AttachFileIcon />}
                            variant="outlined"
                            clickable
                            component="a"
                            href={`https://drive.google.com/file/d/${attachment.drive_file_id}/view`}
                            target="_blank"
                            rel="noopener noreferrer"
                            // The row itself is the edit affordance — opening the
                            // bill must not also open the edit dialog.
                            onClick={(event) => event.stopPropagation()}
                            label={attachment.file_name}
                          />
                        </Tooltip>
                      ),
                    )}
                  </Box>
                )}
                <Chip
                  size="small"
                  sx={{ mt: 0.75 }}
                  label={t('ledger.balance_chip', { amount: maskAmount(formatAmount(balanceAfter), showAmounts) })}
                />
              </Box>
              <Box sx={{ textAlign: 'right', ml: 1 }}>
                <Typography
                  variant="subtitle1"
                  color={record.direction === 'paid' ? 'error.main' : 'success.main'}
                >
                  {showAmounts ? formatAmount(Number(record.amount)) : <MaskedAmount />}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {record.direction === 'paid' ? t('home.you_gave') : t('home.you_got')}
                </Typography>
              </Box>
              </>
            );
            // The whole row is the edit affordance — without expenses.edit it
            // renders as a plain (non-interactive) list item instead (§3).
            return canEdit ? (
              <ListItemButton
                key={record.id}
                divider
                onClick={() => openEdit(record)}
                sx={{ alignItems: 'flex-start', py: 1.5 }}
              >
                {rowContent}
              </ListItemButton>
            ) : (
              <ListItem key={record.id} divider sx={{ alignItems: 'flex-start', py: 1.5 }}>
                {rowContent}
              </ListItem>
            );
          })}
        </List>
      )}

      {canCreate ? (
      // FitButtonRow: at a large browser font both labels shrink together to one
      // line (Android parity) instead of one wrapping onto two.
      <FitButtonRow
        sx={{
          position: 'fixed',
          left: { xs: 0, md: 220 },
          right: 0,
          bottom: { xs: 56, md: 0 },
          p: 2,
          bgcolor: 'background.paper',
          borderTop: 1,
          borderColor: 'divider',
        }}
      >
        <Button
          fullWidth
          size="large"
          variant="contained"
          color="error"
          onClick={() => openAdd('paid')}
        >
          <FitButtonLabel>{t('ledger.you_gave_button')}</FitButtonLabel>
        </Button>
        <Button
          fullWidth
          size="large"
          variant="contained"
          color="success"
          onClick={() => openAdd('received')}
        >
          <FitButtonLabel>{t('ledger.you_got_button')}</FitButtonLabel>
        </Button>
      </FitButtonRow>
      ) : null}

      <EntryDialog
        open={dialogOpen}
        partyId={partyId}
        direction={dialogDirection}
        entry={dialogEntry}
        canDelete={canDelete}
        onClose={() => setDialogOpen(false)}
        onSaved={() => {
          setDialogOpen(false);
          void reload();
        }}
      />

      {canManageParties ? (
        <EditPartyDialog
          open={editOpen}
          party={party}
          canDelete={canDelete}
          onClose={() => setEditOpen(false)}
          onSaved={(updated) => {
            setEditOpen(false);
            setParty(updated);
          }}
          onDeleted={() => {
            setEditOpen(false);
            // The list screen shows the "{name} deleted" notice after we land.
            try {
              window.sessionStorage.setItem(PARTY_DELETED_NOTICE_KEY, party.name);
            } catch {
              // Storage unavailable (private mode) — skip the notice.
            }
            router.push('/expenses');
          }}
        />
      ) : null}
    </Box>
  );
}
