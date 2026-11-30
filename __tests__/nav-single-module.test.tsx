/**
 * Single-module nav (shared D15, amended 2026-11-30 on owner feedback: "if
 * someone has just one tab access, no point in showing just one tab icon in
 * the bottom toolbar, or the left pane on web"). With exactly ONE viewable
 * module the shell renders no desktop rail and no mobile bottom bar; the
 * title-bar Menu kebab is the nav on every width and the Menu lists the
 * module under More so the member can get back to it. 0 and 2+ modules keep
 * their existing chrome.
 */
import { render, screen, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { NextIntlClientProvider } from 'next-intl';
import type { AnchorHTMLAttributes, ReactNode } from 'react';
import theme from '@/theme/theme';
import en from '../messages/en.json';
import hi from '../messages/hi.json';
import hiLatn from '../messages/hi-Latn.json';
import MenuHome from '@/app/[locale]/(app)/menu/_components/MenuHome';
import AppShell from '@/components/AppShell';
import { resolveNavLayout } from '@/components/navSections';
import type { Membership } from '@/lib/permissions/useMembership';
import { emptyPermissions, type MemberPermissions } from '@/lib/permissions/permissions';

const mockUseMembership = jest.fn();
jest.mock('@/lib/permissions/useMembership', () => ({
  useMembership: () => mockUseMembership(),
}));

jest.mock('@/lib/hooks/useSignedIn', () => ({ useSignedIn: () => true }));
jest.mock('@/lib/guest/guest', () => ({ isGuestMode: jest.fn(() => false) }));
jest.mock('@/lib/outbox/useOutbox', () => ({
  useOutbox: () => ({ pendingCount: 0, syncing: false }),
}));
jest.mock('@/lib/supabase/client', () => ({
  createClient: jest.fn(() => null),
  createRemoteClient: jest.fn(() => ({
    auth: {
      getUser: jest.fn(async () => ({ data: { user: { email: 'member@example.com' } }, error: null })),
      getSession: jest.fn(async () => ({ data: { session: { user: { id: 'u2' } } } })),
    },
  })),
}));

const mockPathname = jest.fn(() => '/booking');
jest.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children?: ReactNode } & AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useRouter: () => ({ push: jest.fn() }),
  usePathname: () => mockPathname(),
}));

type Messages = typeof en;
type Module = 'booking' | 'expenses' | 'inventory' | 'notes' | 'files';

function membership(view: Module[], overrides: Partial<Membership> = {}): Membership {
  const permissions: MemberPermissions = emptyPermissions();
  for (const mod of view) {
    (permissions[mod] as { view: boolean }).view = true;
  }
  return {
    supabase: {} as Membership['supabase'],
    business: { id: 'b1', name: 'Sharma Palace', owner_user_id: 'u1', owner_name: 'Ramesh' } as Membership['business'],
    userId: 'u2',
    isOwner: false,
    permissions,
    loading: false,
    error: null,
    refresh: jest.fn(),
    ...overrides,
  };
}

function renderShell(children: ReactNode = null, locale = 'en', messages: Messages = en) {
  return render(
    <ThemeProvider theme={theme}>
      <NextIntlClientProvider locale={locale} messages={messages}>
        <AppShell>{children}</AppShell>
      </NextIntlClientProvider>
    </ThemeProvider>,
  );
}

function kebab(): HTMLAnchorElement {
  const link = document.querySelector('[data-testid="MoreVertIcon"]')?.closest('a');
  if (!link) {
    throw new Error('kebab not rendered');
  }
  return link;
}

/** Every CSS rule Emotion injected (it uses insertRule, so read the CSSOM), whitespace stripped. */
function injectedCss(): string {
  return Array.from(document.styleSheets)
    .flatMap((sheet) => Array.from(sheet.cssRules).map((rule) => rule.cssText))
    .join('\n')
    .replace(/\s+/g, '');
}

/** True when one of `el`'s Emotion classes is set to display:none from the md breakpoint (900px) up. */
function hiddenFromMd(el: Element): boolean {
  const css = injectedCss();
  return Array.from(el.classList)
    .filter((cls) => cls.startsWith('css-'))
    .some((cls) => css.includes(`@media(min-width:900px){.${cls}{display:none;}}`));
}

/** True when one of `el`'s Emotion classes sets `decl` at the xs breakpoint (theme spacing is a CSS variable). */
function xsRule(el: Element, decl: string): boolean {
  const css = injectedCss();
  return Array.from(el.classList)
    .filter((cls) => cls.startsWith('css-'))
    .some((cls) => css.includes(`@media(min-width:0px){.${cls}{${decl}`));
}

const rail = () => document.querySelector('.MuiDrawer-root');
const bottomBar = () => document.querySelector('.MuiBottomNavigation-root');
const barTabs = () => Array.from(document.querySelectorAll('.MuiBottomNavigationAction-root')).map((el) => el.textContent);

beforeEach(() => {
  jest.clearAllMocks();
  mockPathname.mockReturnValue('/booking');
});

describe('resolveNavLayout', () => {
  it('routes the sole visible module to the overflow set and empties rail + bar', () => {
    const layout = resolveNavLayout(membership(['files']));
    expect(layout.singleModule).toBe(true);
    expect(layout.rail).toEqual([]);
    expect(layout.bar).toEqual([]);
    expect(layout.overflow.map((s) => s.key)).toEqual(['files']);
  });

  it('keeps rail + bar for two modules (nothing overflows)', () => {
    const layout = resolveNavLayout(membership(['booking', 'notes']));
    expect(layout.singleModule).toBe(false);
    expect(layout.rail.map((s) => s.key)).toEqual(['booking', 'notes']);
    expect(layout.bar.map((s) => s.key)).toEqual(['booking', 'notes']);
    expect(layout.overflow).toEqual([]);
  });

  it('keeps the zero-module shape (no modules anywhere, not single)', () => {
    const layout = resolveNavLayout(membership([]));
    expect(layout).toMatchObject({ rail: [], bar: [], overflow: [], singleModule: false });
  });

  it('fails open (every module, not single) while membership is loading', () => {
    const layout = resolveNavLayout(membership(['booking'], { loading: true }));
    expect(layout.singleModule).toBe(false);
    expect(layout.bar).toHaveLength(5);
  });
});

/** Guide screen id of each module's landing route (src/lib/help/guide.ts SCREEN_FOR_PATH). */
const SCREEN_OF_MODULE = {
  booking: 'booking_calendar',
  expenses: 'expenses_home',
  inventory: 'inventory_stock',
  notes: 'notes',
  files: 'files',
} as const;

describe('AppShell with exactly one viewable module', () => {
  it.each(['booking', 'expenses', 'inventory', 'notes', 'files'] as const)(
    '%s only: no rail, no bottom bar, content in main, kebab → Menu on every width',
    (mod) => {
      mockUseMembership.mockReturnValue(membership([mod]));
      mockPathname.mockReturnValue(`/${mod}`);
      renderShell(<span>single-module-probe</span>);

      expect(rail()).toBeNull();
      expect(screen.queryByRole('navigation')).toBeNull();
      expect(bottomBar()).toBeNull();
      expect(screen.getByRole('main')).toHaveTextContent('single-module-probe');
      // No bar → no bar-height bottom padding on mobile (spacing 3, not the bar's 10).
      expect(xsRule(screen.getByRole('main'), 'padding-bottom:calc(3*var(--mui-spacing))')).toBe(true);
      expect(xsRule(screen.getByRole('main'), 'padding-bottom:calc(10*var(--mui-spacing))')).toBe(false);

      const link = kebab();
      // The kebab remembers the screen it opens the Menu from (Menu → Help).
      expect(link).toHaveAttribute('href', `/menu?from=${SCREEN_OF_MODULE[mod]}`);
      expect(link).toHaveAccessibleName(en.common.nav.menu);
      expect(hiddenFromMd(link)).toBe(false);
    },
  );

  it.each([
    { locale: 'en', messages: en },
    { locale: 'hi', messages: hi as Messages },
    { locale: 'hi-Latn', messages: hiLatn as Messages },
  ])('Menu lists the module under More, linking back to it ($locale)', ({ locale, messages }) => {
    mockUseMembership.mockReturnValue(membership(['booking']));
    mockPathname.mockReturnValue('/menu');
    renderShell(<MenuHome title={messages.menu.home.title} />, locale, messages);

    expect(rail()).toBeNull();
    expect(bottomBar()).toBeNull();
    expect(kebab()).toHaveAttribute('aria-current', 'page');
    expect(kebab()).toHaveAccessibleName(messages.common.nav.menu);
    const main = screen.getByRole('main');
    expect(within(main).getByText(messages.files.nav.more_section)).toBeInTheDocument();
    const back = within(main).getByRole('link', { name: messages.common.nav.booking });
    expect(back).toHaveAttribute('href', '/booking');
    // The rest of the Menu is untouched.
    expect(within(main).getByText(messages.menu.section.settings)).toBeInTheDocument();
  });
});

describe('AppShell with 0 or 2+ modules (unchanged)', () => {
  it('two modules: rail (modules + Menu last), two-tab bar, kebab hidden from md up', () => {
    mockUseMembership.mockReturnValue(membership(['booking', 'files']));
    renderShell();

    expect(rail()).not.toBeNull();
    const railLabels = Array.from(screen.getByRole('navigation').querySelectorAll('.MuiListItemText-primary')).map(
      (el) => el.textContent,
    );
    expect(railLabels).toEqual([en.common.nav.booking, en.files.nav.tab, en.common.nav.menu]);
    expect(barTabs()).toEqual([en.common.nav.booking, en.files.nav.tab]);
    expect(hiddenFromMd(kebab())).toBe(true);
    // The bar keeps the content clear of it (positive control for the padding check).
    expect(xsRule(screen.getByRole('main'), 'padding-bottom:calc(10*var(--mui-spacing))')).toBe(true);
  });

  it('two modules: the Menu has no More section', () => {
    mockUseMembership.mockReturnValue(membership(['booking', 'files']));
    mockPathname.mockReturnValue('/menu');
    renderShell(<MenuHome title={en.menu.home.title} />);
    expect(within(screen.getByRole('main')).queryByText(en.files.nav.more_section)).not.toBeInTheDocument();
  });

  it('owner: all five modules in the bar', () => {
    mockUseMembership.mockReturnValue(membership([], { isOwner: true }));
    renderShell();
    expect(barTabs()).toHaveLength(5);
    expect(rail()).not.toBeNull();
  });

  it('zero modules: no bar, rail holds only Menu, kebab hidden from md up', () => {
    mockUseMembership.mockReturnValue(membership([]));
    mockPathname.mockReturnValue('/menu');
    renderShell();
    expect(bottomBar()).toBeNull();
    const railLabels = Array.from(screen.getByRole('navigation').querySelectorAll('.MuiListItemText-primary')).map(
      (el) => el.textContent,
    );
    expect(railLabels).toEqual([en.common.nav.menu]);
    expect(hiddenFromMd(kebab())).toBe(true);
  });
});
