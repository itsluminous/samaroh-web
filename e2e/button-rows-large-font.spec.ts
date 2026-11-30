/**
 * Side-by-side button rows at a LARGE browser font on a phone (360px, root font
 * 200% — the web counterpart of Android's largest font scale), hermetic guest
 * mode: the expenses ledger's fixed "You gave / You got" bar keeps both labels on
 * ONE line at one shared size, and dialog actions wrap whole buttons instead of
 * squeezing one label onto several lines. Screenshots in
 * test-results/button-rows-large-font/.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { authConfigured, msg, type Locale } from './helpers';

test.skip(authConfigured, 'hermetic-only: route protection is active in authenticated mode');

test.use({ viewport: { width: 360, height: 760 }, isMobile: true, hasTouch: true });

const SHOTS = 'test-results/button-rows-large-font';

async function largeFont(page: Page) {
  await page.addInitScript(() => {
    const apply = () => {
      if (!document.getElementById('e2e-large-font')) {
        const style = document.createElement('style');
        style.id = 'e2e-large-font';
        style.textContent = 'html { font-size: 200% !important; }';
        document.head.appendChild(style);
      }
    };
    if (document.head) apply();
    else document.addEventListener('DOMContentLoaded', apply);
  });
}

/** Lines a button label renders on, its horizontal overflow and font size. */
async function labelMetrics(button: Locator) {
  return button.evaluate((el) => {
    const label = (el.querySelector('[data-fit-label]') as HTMLElement | null) ?? (el as HTMLElement);
    const s = getComputedStyle(label);
    // Lines = distinct baselines of the TEXT (icons ignored), tops within 4px merged.
    const tops: number[] = [];
    const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of Array.from(range.getClientRects())) {
        if (r.width > 0 && !tops.some((t) => Math.abs(t - r.top) < 4)) tops.push(r.top);
      }
    }
    return { lines: tops.length, overflow: label.scrollWidth - label.clientWidth, fontPx: parseFloat(s.fontSize) };
  });
}

async function seedLedger(page: Page): Promise<string> {
  await page.goto('/en/sign-in');
  await page.getByRole('button', { name: msg('en', 'onboarding.sign_in.continue_offline') }).click();
  await page.getByLabel(msg('en', 'onboarding.create.name_label')).fill('E2E Guest Hall');
  await page.getByLabel(msg('en', 'onboarding.create.owner_label')).fill('E2E Owner');
  await page.getByRole('button', { name: msg('en', 'onboarding.create.submit') }).click();
  await page.waitForURL(/\/en\/booking/);
  const today = new Date();
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  await page.getByRole('button', { name: msg('en', 'booking.calendar.add') }).click();
  await page.getByLabel(msg('en', 'booking.form.customer_name')).fill('Priya Sharma');
  await page.getByLabel(msg('en', 'booking.form.start_date')).fill(iso);
  await page.getByLabel(msg('en', 'booking.form.end_date')).fill(iso);
  await page.getByRole('button', { name: msg('en', 'common.action.save') }).click();
  await page.getByText('Priya Sharma').first().click();
  await page.getByRole('button', { name: msg('en', 'booking.card.action_record_expense') }).click();
  const dialog = page.getByRole('dialog').filter({ hasText: msg('en', 'booking.card.action_record_expense') });
  const partyName = (await dialog.getByTestId('entry-party-name').textContent())!;
  await dialog.getByLabel(msg('en', 'expenses.entry.amount_label')).fill('2500');
  await dialog.getByRole('button', { name: msg('en', 'common.action.save') }).click();
  await expect(page.getByTestId('expenses-history')).toBeVisible();
  return partyName;
}

for (const locale of ['en', 'hi', 'hi-Latn'] as Locale[]) {
  test(`ledger bar labels stay on one line at a large font (${locale})`, async ({ page }) => {
    await largeFont(page);
    const party = await seedLedger(page);
    await page.goto(`/${locale}/expenses`);
    await page.getByText(party).first().click();
    const gave = page.getByRole('button', { name: msg(locale, 'expenses.ledger.you_gave_button') });
    const got = page.getByRole('button', { name: msg(locale, 'expenses.ledger.you_got_button') });
    await expect(gave).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/ledger-bar-${locale}.png` });
    const metrics = [await labelMetrics(gave), await labelMetrics(got)];
    for (const m of metrics) {
      expect(m.lines).toBe(1);
      expect(m.overflow).toBeLessThanOrEqual(1);
    }
    // One shared label size, shrunk below the button's own size, never below the 14px floor.
    expect(metrics[0]!.fontPx).toBe(metrics[1]!.fontPx);
    expect(metrics[0]!.fontPx).toBeGreaterThanOrEqual(14);
    const buttonPx = await gave.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(metrics[0]!.fontPx).toBeLessThan(buttonPx);
    // No ellipsis: the text's fractional width fits its slot.
    for (const button of [gave, got]) {
      const fits = await button.evaluate((el) => {
        const label = el.querySelector('[data-fit-label]') as HTMLElement;
        const range = document.createRange();
        range.selectNodeContents(label);
        return range.getBoundingClientRect().width <= label.getBoundingClientRect().width;
      });
      expect(fits).toBe(true);
    }
    // Equal-width buttons in one row.
    const [a, b] = [await gave.boundingBox(), await got.boundingBox()];
    expect(Math.abs(a!.y - b!.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(a!.width - b!.width)).toBeLessThanOrEqual(1);
  });
}

test('dialog actions wrap whole buttons at a large font (hi-Latn)', async ({ page }) => {
  await largeFont(page);
  const party = await seedLedger(page);
  await page.goto('/hi-Latn/expenses');
  await page.getByText(party).first().click();
  await page.getByRole('button', { name: msg('hi-Latn', 'expenses.ledger.you_gave_button') }).click();
  const dialog = page.getByRole('dialog');
  const save = dialog.getByRole('button', { name: msg('hi-Latn', 'common.action.save') });
  const cancel = dialog.getByRole('button', { name: msg('hi-Latn', 'common.action.cancel') });
  await expect(save).toBeVisible();
  await page.waitForTimeout(600); // dialog enter transition
  await page.screenshot({ path: `${SHOTS}/entry-dialog-actions-hi-Latn.png` });
  for (const button of [save, cancel]) {
    expect((await labelMetrics(button)).lines).toBe(1);
  }
});

test('booking detail sticky actions never squeeze a label beside a neighbour (hi-Latn)', async ({ page }) => {
  await largeFont(page);
  await seedLedger(page);
  await page.goto('/hi-Latn/booking');
  await page.getByText('Priya Sharma').first().click();
  const actions = page.getByTestId('booking-detail-actions');
  await expect(actions).toBeVisible();
  await page.waitForTimeout(600); // drawer enter transition
  await page.screenshot({ path: `${SHOTS}/booking-detail-actions-hi-Latn.png` });
  const buttons = actions.locator('button, a');
  const count = await buttons.count();
  expect(count).toBeGreaterThan(1);
  // The row wraps WHOLE buttons (flex-wrap). A label longer than the drawer itself may
  // still wrap inside its own button — but only on a line it has to itself, never
  // squeezed beside a neighbour (the reported alarm-row defect).
  const boxes = [];
  for (let i = 0; i < count; i += 1) {
    const box = (await buttons.nth(i).boundingBox())!;
    boxes.push({ ...box, lines: (await labelMetrics(buttons.nth(i))).lines });
  }
  for (const [i, b] of boxes.entries()) {
    if (b.lines === 1) continue;
    const sharesLine = boxes.some((o, j) => j !== i && o.y < b.y + b.height - 1 && b.y < o.y + o.height - 1);
    expect(sharesLine, `wrapped action ${i} shares its line`).toBe(false);
  }
});
