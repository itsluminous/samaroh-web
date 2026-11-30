/**
 * Single-module nav (shared D15, amended 2026-11-30): a member who can view
 * exactly ONE module gets no desktop rail and no mobile bottom bar — the
 * module fills the width and the title-bar Menu kebab is the nav on every
 * width; the Menu lists the module under More as the way back. Hermetic:
 * guest mode (on-device Dexie store) re-shaped into a non-owner membership
 * with `booking.view` only. A full-access guest keeps the multi-module chrome.
 * Captures screenshots per locale (test-results/nav-single-*.png).
 */
import { type Page, expect, test } from '@playwright/test';
import { LOCALES, type Locale, authConfigured, msg } from './helpers';

test.skip(authConfigured, 'hermetic-only: guest mode needs the unconfigured-Supabase build');

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };

async function enterGuest(page: Page): Promise<void> {
  await page.goto('/en/sign-in');
  await page.getByRole('button', { name: msg('en', 'onboarding.sign_in.continue_offline') }).click();
  await page.getByLabel(msg('en', 'onboarding.create.name_label')).fill('Sharma Palace');
  await page.getByLabel(msg('en', 'onboarding.create.owner_label')).fill('Ramesh');
  await page.getByRole('button', { name: msg('en', 'onboarding.create.submit') }).click();
  await page.waitForURL(/\/en\/booking/);
}

/** Re-shapes the guest into a non-owner member who can view Booking only. */
async function makeBookingOnlyMember(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('samaroh-guest-data');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(['businesses', 'business_members'], 'readwrite');
          const businesses = tx.objectStore('businesses');
          businesses.getAll().onsuccess = (ev) => {
            for (const row of (ev.target as IDBRequest<Record<string, unknown>[]>).result) {
              businesses.put({ ...row, owner_user_id: 'someone-else' });
            }
          };
          const members = tx.objectStore('business_members');
          members.getAll().onsuccess = (ev) => {
            for (const row of (ev.target as IDBRequest<Record<string, unknown>[]>).result) {
              members.put({ ...row, is_owner: false, permissions: { booking: { view: true } } });
            }
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
}

const kebab = (page: Page, locale: Locale) =>
  page.getByRole('banner').getByRole('link', { name: msg(locale, 'common.nav.menu') });

test.describe('single viewable module', () => {
  for (const locale of LOCALES) {
    test(`no rail, no bottom bar, kebab → Menu → More → module (${locale})`, async ({ page }) => {
      await enterGuest(page);
      await makeBookingOnlyMember(page);

      // Desktop: no rail; the calendar starts at the left edge; kebab shown.
      await page.setViewportSize(DESKTOP);
      await page.goto(`/${locale}/booking`);
      await expect(kebab(page, locale)).toBeVisible();
      await expect(page.locator('.MuiDrawer-root')).toHaveCount(0);
      await expect(page.getByRole('navigation')).toHaveCount(0);
      await expect(page.locator('.MuiBottomNavigation-root')).toHaveCount(0);
      const mainBox = await page.getByRole('main').boundingBox();
      expect(mainBox?.x).toBe(0);
      expect(mainBox?.width).toBe(DESKTOP.width);
      await page.screenshot({ path: `test-results/nav-single-desktop-${locale}.png` });

      // Phone: no bottom bar either.
      await page.setViewportSize(PHONE);
      await expect(kebab(page, locale)).toBeVisible();
      await expect(page.locator('.MuiBottomNavigation-root')).toHaveCount(0);
      await page.screenshot({ path: `test-results/nav-single-phone-${locale}.png` });

      // Menu: More lists the sole module; tapping it goes back.
      await kebab(page, locale).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/menu\\?from=booking_calendar$`));
      const main = page.getByRole('main');
      await expect(main.getByText(msg(locale, 'files.nav.more_section'), { exact: true })).toBeVisible();
      await page.screenshot({ path: `test-results/nav-single-phone-menu-${locale}.png` });
      await main.getByRole('link', { name: msg(locale, 'common.nav.booking') }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/booking$`));
    });
  }
});

test('full access (owner guest): rail on desktop and the five-tab bar on the phone are unchanged', async ({ page }) => {
  await enterGuest(page);

  await page.setViewportSize(DESKTOP);
  await page.goto('/en/booking');
  await expect(page.locator('.MuiDrawer-root')).toHaveCount(1);
  await expect(page.getByRole('navigation').getByText(msg('en', 'common.nav.menu'))).toBeVisible();
  await expect(kebab(page, 'en')).toBeHidden();
  await page.screenshot({ path: 'test-results/nav-multi-desktop-en.png' });

  await page.setViewportSize(PHONE);
  const tabs = page.locator('.MuiBottomNavigation-root .MuiBottomNavigationAction-root');
  await expect(tabs).toHaveCount(5);
  await expect(kebab(page, 'en')).toBeVisible();
  await page.screenshot({ path: 'test-results/nav-multi-phone-en.png' });

  await kebab(page, 'en').click();
  await expect(page.getByRole('main').getByText(msg('en', 'files.nav.more_section'), { exact: true })).toHaveCount(0);
});
