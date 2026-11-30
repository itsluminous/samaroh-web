/**
 * Multi-business (Option B): the title-bar business switcher, the
 * first-sign-in "Choose a business" page and Create new business. Hermetic:
 * guest mode (on-device Dexie store) stands in for an account; the extra
 * businesses are written straight into that store (one owned, one via an
 * active membership, plus a pending invite that must not show). Captures
 * screenshots per locale, light and dark, desktop and phone
 * (test-results/business-switcher/).
 */
import { type Page, expect, test } from '@playwright/test';
import { LOCALES, type Locale, authConfigured, msg } from './helpers';

test.skip(authConfigured, 'hermetic-only: guest mode needs the unconfigured-Supabase build');

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
const SHOTS = 'test-results/business-switcher';

/** Fixed guest ids (src/lib/guest/guest.ts). */
const GUEST_USER_ID = '00000000-0000-4000-8000-00000000a11d';
const GUEST_BUSINESS_ID = '00000000-0000-4000-8000-00000000b125';
const OWNED = 'Shree Ganesh Marriage Hall';

async function enterGuest(page: Page): Promise<void> {
  await page.goto('/en/sign-in');
  await page.getByRole('button', { name: msg('en', 'onboarding.sign_in.continue_offline') }).click();
  await page.getByLabel(msg('en', 'onboarding.create.name_label')).fill(OWNED);
  await page.getByLabel(msg('en', 'onboarding.create.owner_label')).fill('Ramesh');
  await page.getByRole('button', { name: msg('en', 'onboarding.create.submit') }).click();
  await page.waitForURL(/\/en\/booking/);
}

/** Adds Krishna Vatika (owned), Royal Banquet & Lawns (active member) and a pending invite. */
async function addBusinesses(page: Page): Promise<void> {
  await page.evaluate(
    ({ me }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('samaroh-guest-data');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(['businesses', 'business_members'], 'readwrite');
          const now = new Date().toISOString();
          const biz = (id: string, name: string, owner: string) => ({
            id,
            name,
            business_type: 'Marriage Hall',
            address: null,
            owner_name: 'Ramesh',
            logo_path: null,
            currency: 'INR',
            invoice_prefix: 'INV',
            invoice_counter: 0,
            owner_user_id: owner,
            created_at: now,
            updated_at: now,
            deleted_at: null,
          });
          const row = (id: string, businessId: string, status: string) => ({
            id,
            business_id: businessId,
            invited_email: '',
            user_id: me,
            display_name: 'Ramesh',
            is_owner: false,
            status,
            permissions: {},
            created_at: now,
            updated_at: now,
            deleted_at: null,
          });
          const businesses = tx.objectStore('businesses');
          businesses.put(biz('00000000-0000-4000-8000-0000000000b2', 'Krishna Vatika', me));
          businesses.put(biz('00000000-0000-4000-8000-0000000000b3', 'Royal Banquet & Lawns', 'someone-else'));
          businesses.put(biz('00000000-0000-4000-8000-0000000000b4', 'Aaa Invited Hall', 'someone-else'));
          const members = tx.objectStore('business_members');
          members.put(row('00000000-0000-4000-8000-0000000000c3', '00000000-0000-4000-8000-0000000000b3', 'active'));
          members.put(row('00000000-0000-4000-8000-0000000000c4', '00000000-0000-4000-8000-0000000000b4', 'invited'));
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    { me: GUEST_USER_ID },
  );
}

/** Remembers a business the way the switcher does (cookie). */
async function remember(page: Page, businessId: string): Promise<void> {
  await page.context().addCookies([
    { name: 'samaroh_business', value: businessId, domain: 'localhost', path: '/', sameSite: 'Lax' },
  ]);
}

/** Lets the dialog / drawer enter transition and the button ripple finish before a screenshot. */
async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(700);
}

const switcherButton = (page: Page, locale: Locale, business: string) =>
  page.getByRole('banner').getByRole('button', { name: msg(locale, 'business.switcher.open').replace('{business}', business) });

const switcherDialog = (page: Page, locale: Locale) =>
  page.getByRole('dialog', { name: msg(locale, 'business.switcher.title') });

/** Names of the business rows, in order, and whether Create new business is the last button. */
async function readSwitcher(page: Page, locale: Locale) {
  const dialog = switcherDialog(page, locale);
  const rows = await dialog.getByTestId('business-list').getByRole('button').allTextContents();
  const buttons = dialog.getByRole('button');
  const last = buttons.nth((await buttons.count()) - 1);
  const createIsLast = (await last.textContent()) === msg(locale, 'business.switcher.create');
  return { rows, createIsLast };
}

for (const locale of LOCALES) {
  test(`switcher with 3 businesses: order, current marked, Create last, switch (${locale})`, async ({ page }) => {
    await enterGuest(page);
    await addBusinesses(page);
    await remember(page, GUEST_BUSINESS_ID);

    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const [width, size] of [
        ['desktop', DESKTOP],
        ['phone', PHONE],
      ] as const) {
        await page.setViewportSize(size);
        await page.goto(`/${locale}/booking`);
        await switcherButton(page, locale, OWNED).click();
        const dialog = switcherDialog(page, locale);
        await expect(dialog).toBeVisible();
        const { rows, createIsLast } = await readSwitcher(page, locale);
        // Owned first, then by name; the pending invite is not usable.
        expect(rows).toHaveLength(3);
        expect(rows[0]).toContain('Krishna Vatika');
        expect(rows[1]).toContain(OWNED);
        expect(rows[2]).toContain('Royal Banquet & Lawns');
        expect(createIsLast).toBe(true);
        const current = dialog.locator('[aria-current="true"]');
        await expect(current).toHaveCount(1);
        await expect(current).toContainText(OWNED);
        await expect(current).toContainText(
          msg(locale, 'business.switcher.role_current').replace('{role}', msg(locale, 'menu.members.owner_badge')),
        );
        if (width === 'phone') {
          await expect(page.locator('.MuiDrawer-paperAnchorBottom')).toBeVisible();
        }
        await settle(page);
        await page.screenshot({ path: `${SHOTS}/switcher-3-${width}-${scheme}-${locale}.png` });
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
      }
    }

    // Switch: cookie + full reload into the picked business, confirmed once.
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize(DESKTOP);
    await page.goto(`/${locale}/booking`);
    await switcherButton(page, locale, OWNED).click();
    await switcherDialog(page, locale).getByRole('button', { name: /Royal Banquet & Lawns/ }).click();
    await expect(switcherButton(page, locale, 'Royal Banquet & Lawns')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/${locale}/booking$`));
    await expect(
      page.getByText(msg(locale, 'business.switcher.switched').replace('{business}', 'Royal Banquet & Lawns')),
    ).toBeVisible();
    const cookie = (await page.context().cookies()).find((c) => c.name === 'samaroh_business');
    expect(cookie?.value).toBe('00000000-0000-4000-8000-0000000000b3');
    // A plain relaunch keeps it (no picker, no switch back).
    await page.goto(`/${locale}`);
    await expect(switcherButton(page, locale, 'Royal Banquet & Lawns')).toBeVisible();
    await switcherButton(page, locale, 'Royal Banquet & Lawns').click();
    await expect(switcherDialog(page, locale).locator('[aria-current="true"]')).toContainText('Royal Banquet & Lawns');
  });

  test(`switcher with 1 business: it plus Create; guest Create asks to sign in (${locale})`, async ({ page }) => {
    await enterGuest(page);
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const [width, size] of [
        ['desktop', DESKTOP],
        ['phone', PHONE],
      ] as const) {
        await page.setViewportSize(size);
        await page.goto(`/${locale}/booking`);
        await switcherButton(page, locale, OWNED).click();
        const { rows, createIsLast } = await readSwitcher(page, locale);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toContain(OWNED);
        expect(createIsLast).toBe(true);
        await settle(page);
        await page.screenshot({ path: `${SHOTS}/switcher-1-${width}-${scheme}-${locale}.png` });
        await page.keyboard.press('Escape');
      }
    }
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize(DESKTOP);
    await switcherButton(page, locale, OWNED).click();
    await switcherDialog(page, locale).getByRole('button', { name: msg(locale, 'business.switcher.create') }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/sign-in\\?intent=create_business$`));
    await expect(page.getByText(msg(locale, 'business.switcher.create_needs_account'))).toBeVisible();
  });

  test(`choose a business page and the create page (${locale})`, async ({ page }) => {
    await enterGuest(page);
    await addBusinesses(page);
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const [width, size] of [
        ['desktop', DESKTOP],
        ['phone', PHONE],
      ] as const) {
        await page.setViewportSize(size);
        await page.goto(`/${locale}/business/choose`);
        await expect(page.getByRole('heading', { level: 1, name: msg(locale, 'business.picker.title') })).toBeVisible();
        const rows = page.getByTestId('business-list').getByRole('button');
        await expect(rows).toHaveCount(3);
        await expect(page.locator('[aria-current]')).toHaveCount(0);
        const buttons = page.getByRole('button');
        await expect(buttons.nth((await buttons.count()) - 1)).toHaveText(msg(locale, 'business.switcher.create'));
        await page.screenshot({ path: `${SHOTS}/picker-${width}-${scheme}-${locale}.png` });

        // Create new business page. Guest mode cannot own a second business:
        // the page asks to sign in (an account gets the create form).
        await page.goto(`/${locale}/business/new`);
        await expect(page.getByRole('heading', { level: 1, name: msg(locale, 'business.switcher.create') })).toBeVisible();
        await expect(page.getByText(msg(locale, 'business.switcher.create_needs_account'))).toBeVisible();
        await page.screenshot({ path: `${SHOTS}/create-guest-${width}-${scheme}-${locale}.png` });
      }
    }
    // Picking on the picker opens that business.
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize(DESKTOP);
    await page.goto(`/${locale}/business/choose`);
    await page.getByRole('button', { name: /Krishna Vatika/ }).click();
    await expect(switcherButton(page, locale, 'Krishna Vatika')).toBeVisible();
  });
}
