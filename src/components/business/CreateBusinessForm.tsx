'use client';

/**
 * The create-business form (onboarding contract: name*, type, address,
 * owner*), extracted from the sign-in setup step so Create new business
 * (`/business/new`, reached from the switcher and the first-sign-in picker)
 * reuses it with the same `onboarding.create.*` strings. The caller owns the
 * heading and what happens after creation; this owns the fields, the submit
 * and the error notice.
 *
 * `mode="guest"` seeds the on-device guest business (lib/guest/seed);
 * `mode="account"` writes to Supabase through `createOwnedBusiness`.
 */
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useTranslations } from 'next-intl';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createOwnedBusiness, newBusinessIds } from '@/lib/business/createBusiness';
import { seedGuestBusiness } from '@/lib/guest/seed';

/** Suggested business types (shared onboarding contract, free text column). */
export const BUSINESS_TYPE_KEYS = [
  'marriage_hall',
  'banquet_hall',
  'community_hall',
  'guest_house',
  'other',
] as const;

type BusinessTypeKey = (typeof BUSINESS_TYPE_KEYS)[number];

export type CreateBusinessFormProps =
  | {
      mode: 'guest';
      onCreated: () => void;
      children?: ReactNode;
    }
  | {
      mode: 'account';
      supabase: SupabaseClient | null;
      owner: { userId: string; email: string } | null;
      onCreated: (businessId: string) => void;
      /** Extra actions below the submit button (e.g. Cancel). */
      children?: ReactNode;
    };

export default function CreateBusinessForm(props: CreateBusinessFormProps) {
  const t = useTranslations();
  const [name, setName] = useState('');
  const [typeKey, setTypeKey] = useState<BusinessTypeKey>('marriage_hall');
  const [address, setAddress] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [failed, setFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // One business per form: a retry after an error re-sends the same ids, so
  // a first attempt that half-landed is completed, not duplicated.
  const ids = useRef(newBusinessIds());

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) {
      return;
    }
    setFailed(false);
    setSubmitting(true);
    let done = false;
    try {
      const input = {
        name: name.trim(),
        businessType: t(`onboarding.business_type.${typeKey}`),
        address: address.trim() || null,
        ownerName: ownerName.trim(),
      };
      if (props.mode === 'guest') {
        await seedGuestBusiness(input, (key) => t(key));
        done = true;
        props.onCreated();
        return;
      }
      if (!props.supabase || !props.owner) {
        setFailed(true);
        return;
      }
      const result = await createOwnedBusiness(props.supabase, props.owner, input, (key) => t(key), ids.current);
      if (!result.ok) {
        setFailed(true);
        return;
      }
      done = true;
      props.onCreated(result.businessId);
    } catch {
      setFailed(true);
    } finally {
      // After success the caller navigates away; keep the form disabled so a
      // second tap cannot create a second business meanwhile.
      if (!done) {
        setSubmitting(false);
      }
    }
  }

  return (
    <Stack spacing={2} component="form" onSubmit={handleSubmit}>
      {failed && <Alert severity="error">{t('onboarding.create.error')}</Alert>}
      <TextField
        label={t('onboarding.create.name_label')}
        value={name}
        onChange={(e) => setName(e.target.value)}
        required
        disabled={submitting}
      />
      <TextField
        select
        label={t('onboarding.create.type_label')}
        value={typeKey}
        onChange={(e) => setTypeKey(e.target.value as BusinessTypeKey)}
        disabled={submitting}
      >
        {BUSINESS_TYPE_KEYS.map((key) => (
          <MenuItem key={key} value={key}>
            {t(`onboarding.business_type.${key}`)}
          </MenuItem>
        ))}
      </TextField>
      <TextField
        label={t('onboarding.create.address_label')}
        value={address}
        onChange={(e) => setAddress(e.target.value)}
        disabled={submitting}
      />
      <TextField
        label={t('onboarding.create.owner_label')}
        value={ownerName}
        onChange={(e) => setOwnerName(e.target.value)}
        required
        disabled={submitting}
      />
      <Button type="submit" variant="contained" disabled={submitting}>
        {submitting ? t('common.state.loading') : t('onboarding.create.submit')}
      </Button>
      {props.children}
    </Stack>
  );
}
