/**
 * Help lives in the Menu (owner decision 2026-11-30, shared D15 amendment):
 * the title bar has no help button; the Menu — the rail's last item on a
 * desktop, the title-bar kebab on a phone — remembers the screen it was opened
 * from, and its Help row opens the guide at that screen's section. A Menu
 * opened directly falls back to the top of the guide. Hermetic guest mode (a
 * local business, so the title bar shows its name). Three locales; captures
 * screenshots (test-results/help-menu-*.png).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Page, expect, test } from '@playwright/test';
import { LOCALES, type Locale, authConfigured, msg } from './helpers';

test.skip(authConfigured, 'hermetic-only: guest mode needs the unconfigured-Supabase build');

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };

interface GuideScreen {
  id: string;
  title: Record<Locale, string>;
}
const guide = JSON.parse(readFileSync(join(__dirname, '..', 'src', 'generated', 'help', 'guide.json'), 'utf8')) as {
  screens: GuideScreen[];
};
const masterlist = guide.screens.find((s) => s.id === 'inventory_masterlist')!;

async function enterGuest(page: Page): Promise<void> {
  await page.goto('/en/sign-in');
  await page.getByRole('button', { name: msg('en', 'onboarding.sign_in.continue_offline') }).click();
  await page.getByLabel(msg('en', 'onboarding.create.name_label')).fill('Sharma Palace');
  await page.getByLabel(msg('en', 'onboarding.create.owner_label')).fill('Ramesh');
  await page.getByRole('button', { name: msg('en', 'onboarding.create.submit') }).click();
  await page.waitForURL(/\/en\/booking/);
}

async function expectNoHelpInTitleBar(page: Page, locale: Locale): Promise<void> {
  const banner = page.getByRole('banner');
  await expect(banner.getByRole('link', { name: msg(locale, 'menu.help.for_this_screen') })).toHaveCount(0);
  await expect(banner.locator('a[href*="/menu/help"]')).toHaveCount(0);
  await expect(banner.locator('[data-testid="HelpOutlineIcon"]')).toHaveCount(0);
}

const helpRow = (page: Page, locale: Locale) =>
  page.getByRole('main').getByRole('link', { name: new RegExp(`^${msg(locale, 'common.menu.help')}`) });

async function openHelpFromMenu(page: Page, locale: Locale, shot: string): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`/${locale}/menu\\?from=inventory_masterlist$`));
  // The row reads the origin after hydration; wait for it before tapping.
  await expect(helpRow(page, locale)).toHaveAttribute('href', `/${locale}/menu/help?hl=inventory_masterlist`);
  await page.screenshot({ path: `test-results/help-menu-${shot}-menu-${locale}.png` });
  await helpRow(page, locale).click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/menu/help\\?hl=inventory_masterlist$`));
  const section = page.locator('#hl-inventory_masterlist');
  await expect(section).toBeInViewport();
  await expect(section.getByRole('heading', { level: 2, name: masterlist.title[locale] })).toBeVisible();
  await page.screenshot({ path: `test-results/help-menu-${shot}-opened-${locale}.png` });
}

for (const locale of LOCALES) {
  test(`desktop (${locale}): no help button; rail Menu → Help opens the masterlist section`, async ({ page }) => {
    await enterGuest(page);
    await page.setViewportSize(DESKTOP);
    await page.goto(`/${locale}/inventory/masterlist`);
    await expect(page.getByRole('banner').getByText('Sharma Palace')).toBeVisible();
    await expectNoHelpInTitleBar(page, locale);
    await page.screenshot({ path: `test-results/help-menu-desktop-titlebar-${locale}.png` });
    await page.getByRole('navigation').getByRole('link', { name: msg(locale, 'common.nav.menu') }).click();
    await openHelpFromMenu(page, locale, 'desktop');
  });

  test(`phone (${locale}): no help button; kebab → Help opens the masterlist section`, async ({ page }) => {
    await enterGuest(page);
    await page.setViewportSize(PHONE);
    await page.goto(`/${locale}/inventory/masterlist`);
    await expect(page.getByRole('banner').getByText('Sharma Palace')).toBeVisible();
    await expectNoHelpInTitleBar(page, locale);
    await page.screenshot({ path: `test-results/help-menu-phone-titlebar-${locale}.png` });
    await page.getByRole('banner').getByRole('link', { name: msg(locale, 'common.nav.menu') }).click();
    await openHelpFromMenu(page, locale, 'phone');
  });
}

test('Menu opened directly (no origin, or an unknown one): Help opens the top of the guide', async ({ page }) => {
  for (const url of ['/en/menu', '/en/menu?from=not_a_screen']) {
    await page.goto(url);
    await expect(page.getByRole('heading', { name: msg('en', 'menu.home.title') })).toBeVisible();
    await expect(helpRow(page, 'en')).toHaveAttribute('href', '/en/menu/help');
  }
  await helpRow(page, 'en').click();
  await expect(page).toHaveURL(/\/en\/menu\/help$/);
});

test('tapping Menu on the Menu home keeps the origin it was opened with', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/en/inventory/masterlist');
  const kebab = page.getByRole('banner').getByRole('link', { name: msg('en', 'common.nav.menu') });
  await kebab.click();
  await expect(helpRow(page, 'en')).toHaveAttribute('href', '/en/menu/help?hl=inventory_masterlist');
  await kebab.click();
  await expect(page).toHaveURL(/\/en\/menu\?from=inventory_masterlist$/);
  await expect(helpRow(page, 'en')).toHaveAttribute('href', '/en/menu/help?hl=inventory_masterlist');
});
