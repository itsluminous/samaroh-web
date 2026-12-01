# Decisions — samaroh-web

Contract clarifications and notable implementation decisions, newest first.
(The product spec stays the source of truth; entries here record how this
repo interprets it where the spec leaves web-specific latitude.)

## 2026-12-01 — Only the invitee makes a membership active (shared migration 015)

- **Owner decision** (kupraki): owners stop being able to make someone an active member
  without that person accepting. "Open a shared migration task".
- **Database rule** (shared `015_member_consent.sql`): an owner inserts only pending
  invitations for others (`invited`, not owner, no user id; the 004 email link still fills
  the account); only the invitee's Accept turns a row `active`. Owners keep names,
  permissions, revoke and soft delete. Refused for owners: activating, un-deleting or
  restoring someone else's row to `active`, linking a row to another account, moving it to
  another business, marking a not-yet-accepted row as owner, and changing
  `businesses.owner_user_id`. Service role and auth triggers are unchanged.
- **Restore access** now sends the invitation again (`revoked -> invited`, for every row;
  `reactivateMember` in `src/lib/permissions/membersRepo.ts`); the account link stays, so the
  person accepts it in the switcher, picker or sign-in invitations step. The snackbar keeps
  `menu.members.saved` and the row's chip reads Invited. Alternative not taken: an
  `accepted_at` column to allow `revoked -> active` for previously accepted rows (needs a
  backfill judgement on existing rows). Before 015 the database accepts the same update, so
  this works against both schemas.
- **Sign-up no longer accepts** (shared `016_signup_invite_accept.sql`, kupraki: "Require
  Accept after sign-up too"): a new account is linked to its pending invitations and accepts
  them on the join / invitations step, like an existing account. Amends spec §3
  (auto-activation at sign-up). A 0-business account with pending invitations is routed to
  the join step on every way in:
  - `resolveLandingHref` (`src/lib/permissions/landing.ts`): no usable business, a lookup
    that worked, and 1+ of the caller's own pending invitations (`fetchPendingInvites`,
    scoped to the caller's user id or unlinked email) → `/sign-in?step=join`
    (`SIGN_IN_JOIN_ROUTE`); any failure keeps the old `/booking` landing. A usable business
    still wins (the switcher and the sign-in invitations step offer the rest).
  - `SignInForm` with `?step=join` resumes the live session (`auth.getUser()`) through the same
    `continueAfterAuth` as a password sign-in, so the existing join step (Accept & join,
    Check again, Create) shows with no new layout. Without a session the sign-in form stays.
    The parameter is dropped from the address bar once the session is read, so Back from the
    app does not bounce through the step again (Back lands on the plain sign-in page, as
    after a password sign-in). The join step also gains Not now (`business.invites.not_now`),
    which opens Booking's no-business state inside the app shell: the step sits outside the
    shell and the root brings an invite-only account back to it, so this is the way to the
    Menu and its sign-out (which wipes the outbox; sign-out stays only on the Menu identity
    row, shared files-tab-design D15). The shell has no switcher without a business, so the way back to
    the invitation is opening the app again (the root lands on the join step); the guide's
    web join task says so.
  - `src/middleware.ts` exchanges the `?code=` that the sign-up confirmation link and the
    Google return bring back to the app root (PKCE, `exchangeCodeForSession`), then
    redirects to the same URL without the code. Before, route protection sent the code-less
    request to `/sign-in` and dropped the code, so the link never signed anyone in. The
    exchange needs the code-verifier cookie of the browser that started the flow; a link
    opened elsewhere fails and the person signs in with their password (the join step
    follows). An existing session is never replaced.
  The landing fires on both schemas: before 016 for an account invited after it signed up
  (004 links it and keeps it invited) and for a member re-invited by Restore access who has
  no other business; after 016 also for every new sign-up with an invitation. The code
  exchange helps on both. The code leaves the URL before any page renders; it still reaches
  the host's access log (single use, bound to the PKCE verifier).
- **Guide** (shared `help/guide.json`, ADR-108 parity): members show as Invited until they
  tap Accept & join; Restore access (web only) sends the invitation again; Join the business
  you were invited to gains its web step (Your invitations after sign-in).

## 2026-11-30 — Multi-business: title-bar switcher, sign-in picker, Create new business

- **Owner requirement** (kupraki, verbatim): "Please add multi account option. Currently a
  Samaroh user can access only one business associated with their account. On first time
  login, user should have option to choose business they want to load. Once business is
  loaded, they should be able to click on the business name in top to show account picker
  popup. In case they have just one account, they should see option to create new business
  in popup (this means that there is always an option at last in the popup to create a new
  business)". Design: Option B of the multi-business mockups ("Bottom sheet / dialog, Create
  pinned"), kupraki's pick. Builds on the resolver entry below; strings and help tasks are
  shared `51a4d99` (`business.*`, `sign_in.choose_business`, `app_shell.switch_business` /
  `create_business`), unchanged here.
- **Switcher.** `src/components/business/BusinessSwitcher.tsx`: the AppShell title is the
  business name as a button (▾, accessible name `business.switcher.open`, `aria-haspopup`)
  on every layout, single-module included; with no business (signed out, loading, guest
  without one) it stays the plain app name. It opens a MUI `Dialog` (`maxWidth="xs"`), a
  bottom `Drawer` below `sm`: title + Close, the usable businesses in the resolver's order
  (owned first, then by name), Create new business pinned as the footer — always last and
  always visible, so a one-business account sees its business plus Create. Rows
  (`BusinessList.tsx`, shared with the picker) are two-line: the name wraps, the second line
  is the role (`menu.members.owner_badge` for owner/co-owner, `business.role.member`) or
  `business.switcher.role_current`; the current row is tinted, checked and `aria-current`.
  Picking the current one closes; another calls `setActiveBusiness(id, '/<locale>')`
  (cookie + full reload; the root redirect lands on that business's first visible section)
  and a one-shot `business.switcher.switched` snackbar confirms it after the reload
  (sessionStorage flag, shown only if the reloaded business is the one picked).
- **A tab keeps its business.** `resolveActiveBusiness` now prefers the business already
  active in the tab over the cookie (`pickActiveBusiness(usable, currentId, cookieId)`;
  supersedes the cookie-first order of the entry below), and the `BusinessProvider` seeds
  that preference from a per-tab sessionStorage memory (`samaroh.business.tab`, written on
  every resolution and by `setActiveBusiness`, forgotten at sign-out). Switching in one tab
  rewrites the shared cookie; another open tab keeps working on its business, also across
  a remount of the `(app)` layout (locale change, back from `/business/new`), until it
  switches itself. Staying on the current business in the switcher re-points the cookie
  at it when another tab had moved it (`rememberActiveBusiness`, no reload). The
  standalone loaders (Choose a business page, isolated components) never write the memory.
- **Sign-in.** `SignInForm.continueAfterAuth` counts the usable set (`listUsableBusinesses`,
  replacing the "any active row / any owned row" checks): 2+ and the cookie is not one of
  them → `/business/choose`; 1, or 2+ with a usable cookie → the app through the locale
  root (it now pushes `/`, not `/booking`, so the member lands on their first visible
  section like every other way in); 0 → the unchanged invitations / create fork. A fresh
  sign-in (opening the sign-in page) forgets the tab memory first, so the cookie alone
  decides. The Google button returns to `/business/new` when it was reached from guest
  mode's Create (the Google flow itself stays the stub of the Google entry: no
  `/auth/callback` code exchange yet, and that URL must be on the Supabase redirect
  allowlist or it falls back to the root). A failed lookup shows `business.list.load_error` with Retry
  (it no longer falls through to create-business). The server root (`resolveLandingHref`)
  applies the same rule, so every entry that skips the password form — the Google return,
  the sign-up confirmation link, the installed app's `start_url` `/`, an account that
  predates the switcher — asks once too. A valid cookie never asks (plain relaunch).
- **Choose a business** (`/business/choose`, `ChooseBusinessScreen`): outside the app shell
  like sign-in; the same rows as a full page, nothing current, Create new business last.
- **Sign-out clears the remembered business.** `/auth/sign-out` expires `samaroh_business`
  (Path=/) next to the guest flag, so the next sign-in on the device chooses again. Both
  are expired with `Max-Age=0` AND an epoch `Expires`: when `supabase.auth.signOut()` has
  written through `cookies()`, Next.js 15 re-parses the response's Set-Cookie headers and
  drops a zero Max-Age (its `compact` strips falsy values), so a Max-Age-only deletion
  went out as an empty session cookie (seen against a local fake Supabase; the guest flag
  had the same latent defect, harmless because its value no longer read `1`).
- **Create new business** (`/business/new`, `CreateBusinessScreen`): the create form is
  extracted from SignInForm into `CreateBusinessForm` (same `onboarding.create.*` keys;
  SignInForm's setup step uses it for the account and guest cases) and the write into
  `createOwnedBusiness` (business, active owner row, event-type presets — unchanged rows).
  On success the new id becomes the cookie and the app reloads into it. Online only, as
  before. A form keeps its business and owner-row ids across retries and treats a unique
  violation (23505) as already written (then updating the business row to the form's
  current fields), so a retry after a half-landed attempt (business row in, owner row or
  a response lost) completes that business instead of creating a second one. Cancel goes
  to the app root (`router.replace('/')`, never browser history), first re-pointing the
  cookie at this tab's business when the account can still use it. Guest mode (one on-device business): Create goes to
  `/sign-in?intent=create_business`, which shows `business.switcher.create_needs_account`;
  an account with businesses then goes straight to `/business/new`. On a build without
  Supabase the create page shows the not-configured notice instead of a sign-in button
  that cannot work. The phone drawer is lifted to `zIndex.modal` (a temporary Drawer sits
  below the AppBar otherwise), so its backdrop covers the title bar. View-only members see
  Create too (RLS lets any account own a business).
- **Pending invitations** (owner decision 2026-12-01, kupraki: "Add invitations to the
  switcher — show pending invitations at sign in as well as in switcher"; supersedes
  "pending invites stay in onboarding" from the Option B findings). `src/lib/business/
  invitations.ts` (`fetchPendingInvites`, `acceptInvite` = the invitee's self-activation,
  shared migration 004, confirmed by the update's result or a re-read) is shared by
  SignInForm, the switcher and Choose a business. The switcher (loaded each time it opens)
  and Choose a business list them under `business.invites.title` after the businesses and
  before Create new business, which stays last; Accept & join opens that business (cookie +
  reload, the switched snackbar). After sign-in, an account with 1+ usable businesses AND
  pending invitations first gets the invitations step (`onboarding.join.*` cards,
  `business.invites.sign_in_subtitle`, `business.invites.not_now`); Accept opens that
  business, Not now continues as without invitations (picker for 2+ with nothing usable
  remembered); Check again re-reads them. Matching uses the email Supabase returned for
  the sign-in (falling back to the typed one), lower-cased and not trimmed, like 004. 0 usable keeps the existing join step. Guest
  mode never asks. **Scoped to the caller:** RLS lets an owner read every pending row of
  their own business (002 `business_members_select`), so `fetchPendingInvites` keeps only
  rows that name the caller the way 004's self-activation does (`user_id` = caller, or no
  `user_id` and the caller's email) and whose business the account does not already use;
  without that an owner would be offered (and could take over, the guard trigger exempts
  owners) an invitation meant for someone else. While an accept runs the other rows are
  disabled; a failed accept marks the row and re-reads the list. Not shown on
  the Google return for a one-business account (it lands in the app; the switcher lists
  them). Guide: web steps in `app_shell.switch_business` and `sign_in.choose_business`.
- **Call sites.** `AppShell` ← `(app)` layout (now renders `BusinessSwitcher`);
  `BusinessRows` / `CreateBusinessRow` / `InvitationRows` ← `BusinessSwitcher`,
  `ChooseBusinessScreen`; `useInvitations` ← the same two; `fetchPendingInvites` /
  `acceptInvite` ← `useInvitations`, `SignInForm`;
  `CreateBusinessForm` ← `SignInForm`, `CreateBusinessScreen`; `resolveActiveBusiness` ←
  `BusinessProvider`, `resolveLandingHref` (no `currentId` there, unchanged).
- **Tests.** Feature, not a defect: no red-first test. `business-switcher` (3 businesses in
  en/hi/hi-Latn: order, current marked, pending invite absent, Create last; 1 business +
  Create last; switch via the setter; current closes; snackbar once; guest Create → sign-in;
  single-module layout; phone drawer), `sign-in-business-picker` (2+ → picker, usable /
  unusable cookie, 1 → app, 0 → create, lookup error + Retry, intent), `business-pages`
  (picker page, create page account/guest/failure), `sign-out-clears-business`,
  `active-business-resolution` (another tab's switch does not move this tab), updated
  `app-shell-business-name`, `sign-in-join`. e2e `e2e/business-switcher.spec.ts`.

## 2026-11-30 — Help moves into the Menu; no title-bar `?` (shared D15 amendment)

- **Owner requirement** (kupraki, verbatim): "move the help icon to be inside three dot
  menu." Contract: shared `docs/files-tab-design.md` D15 / §6 "Navigation" (amended
  2026-11-30); Android follows as ADR-115. Supersedes the title-bar "Help for this screen"
  button of the 2026-10-23 Help entry below.
- **Shape, no new chrome.** The web kebab is a link to `/menu`, not a dropdown, so "inside
  the three-dot menu" is the Menu's existing Help row. `AppShell` drops the `?` button; the
  title bar is business name, sync indicator, kebab (on the widths it shows).
- **Screen context kept.** Every Menu link (kebab, and the rail's Menu item on desktop)
  carries the screen it is opened from: `menuRouteFrom(screenIdForPath(pathname))` →
  `/menu?from=<screenId>` (`MENU_ORIGIN_PARAM`). `MenuHome` reads it once on mount
  (`useMenuHelpOrigin`, `window.location` like `useHighlightParam`, no Suspense bailout),
  accepts only an exact guide screen id (`menuOriginFromSearch`), and the Help row and the
  Help search result go to `helpRouteFor(origin)` = `/menu/help?hl=<screenId>`; no or an
  unknown origin opens the guide top. On the Menu home itself the Menu links keep `/menu`
  and a plain click does not navigate (`preventDefault`; modifier/middle clicks still open
  a new tab), so the origin survives a tap. The first paint (SSR) of the Help row links the
  guide top until the origin is read after hydration; accepted, as for `useHighlightParam`.
- **Differs from Android on Menu subpages.** A web Menu subpage has no back arrow to the
  Menu home, so its Menu links report the subpage itself (`/menu/settings` →
  `from=settings`, `/menu/about` → `from=menu`) — the same screen the old `?` gave there.
  Android hides the kebab inside the Menu and keeps the kebab's screen for the whole visit
  (ADR-115). The Help page reports none.
- **Unchanged.** `HelpLink` `<link rel="help">` per screen; the catalog key
  `menu.help.for_this_screen` stays (no longer rendered on web; catalog removal is not part
  of this change).
- **Call sites** of the changed shared component `src/components/AppShell.tsx`: the `(app)`
  layout only. New helpers `menuRouteFrom` / `menuOriginFromSearch` (`src/lib/help/guide.ts`):
  `AppShell`, `useMenuHelpOrigin` → `MenuHome`.
- **Tests.** Feature, not a defect: no red-first test. `__tests__/help-page.test.tsx` (no help
  button in the title bar; kebab + rail carry `from` on five routes; Menu home Help row in
  en/hi/hi-Latn opens the origin section; search result too; unknown/hostile origins fall
  back; Menu home links do not navigate), `guide.test.ts` (round-trip + rejection),
  updated kebab-href assertions in `app-shell`, `nav-single-module`,
  `files-permission-gating`; e2e `e2e/help-in-menu.spec.ts` (desktop rail and phone kebab,
  three locales, fallback, origin kept), updated `help`, `hinglish`, `shell-nav`,
  `mobile-nav`, `nav-single-module` specs.

## 2026-11-30 — Side-by-side buttons: shared shrink + wrapping dialog actions (Android ADR-114 parity)

- **Problem.** At a large browser font on a phone, the expenses ledger's fixed
  "You gave / You got" bar (and the inventory item's Add / Remove bar, same shape)
  wrapped each label onto two lines; dialog actions squeezed the last button until
  its label broke ("Save karein"). Android's full-screen reminder had the same
  defect (ADR-114 there); the reminder itself is Android-only.
- **`FitButtonRow` + `FitButtonLabel`** (`menu/_components/FitButtonRow.tsx`, next to
  `AutoShrinkText` — imported, not moved, as shared components change via the
  integrator): equal-width buttons; after layout every label is measured and, if any
  overflows, ALL labels get the same smaller font-size (proportional guess, then 2%
  steps until nothing overflows). Floor `MIN_BUTTON_LABEL_PX` = 14px, the MUI button
  label at default browser font (scaled down with a smaller browser font); below it
  the buttons stack full-width at full size. Overflow is judged on fractional text
  widths with a 1px guard (integer `scrollWidth` hides a sub-pixel ellipsis). Re-fits
  when the row's width changes (ResizeObserver) and when a label's text changes
  (MutationObserver, ripples ignored), from the inherited size. Buttons get 12px side
  padding inside the row. Used by the ledger bar and the item-detail bar. Trade-off
  accepted on the owner's request: at a large browser font a shrunk label can be well
  under the chosen text size; the floor bounds how far.
- **`MuiDialogActions` wraps** (`theme.ts`: `flexWrap: 'wrap'`, `rowGap: 8`): when
  actions don't fit side by side they move whole to the next line instead of shrinking
  — the M3 dialog behaviour on Android. Applies to every dialog.
- **Unchanged, checked:** the booking drawer's sticky actions already wrap whole
  buttons; a label longer than the whole drawer may still wrap inside its own
  full-width button, never beside a neighbour. Notes/expenses create FABs are
  icon-only on phones.
- **e2e:** `button-rows-large-font.spec.ts` (360px, root font 200%; ledger bar in all
  three locales, entry dialog actions, booking drawer actions).

## 2026-11-30 — Single viewable module: no rail, no bottom bar (shared D15 amendment)

- **Owner requirement** (kupraki, verbatim): "If someone has just one tab access, then no
  point in showing just one tab icon in bottom toolbar or in web no point in showing the
  left pane. Remove in such cases." Contract: shared `docs/files-tab-design.md` D15 / §6
  "Navigation" (amended 2026-11-30, shared `b59a379`); Android follows as ADR-112.
- **Rule.** `resolveNavLayout` returns `singleModule: true` when exactly ONE module is
  visible (`MIN_NAV_MODULES = 2` in `src/lib/permissions/visibility.ts`). Then `rail` and
  `bar` are empty and the module moves to `overflow`. `AppShell` renders no desktop
  `Drawer` and no mobile `BottomNavigation`; `<main>` takes the full width (bottom padding
  already follows `bar.length`). 0 modules (rail = Menu only, no bar) and 2+ modules are
  unchanged; degraded modes still fail open to all five.
- **Menu stays reachable on every width.** The title-bar kebab, today `md: none`, shows on
  desktop too when there is no rail (same `MoreVert` link to `/menu`, tinted +
  `aria-current` there). No new chrome.
- **Way back from the Menu.** With no rail and no bar the only route back to the module is
  the Menu: reusing the existing overflow path, the sole module renders under Menu → More
  (`files.nav.more_section`) and is indexed by menu search under that section. Landing is
  unchanged (`firstVisibleSection` already picks the one module).
- **Call sites of the changed shared components** (`src/components/navSections.tsx`
  `resolveNavLayout`, `src/components/AppShell.tsx`): `AppShell` (rail/bar/kebab), the
  `(app)` layout that mounts `AppShell`, `MenuHome` (More rows + `overflowModules` for
  `buildMenuSearchIndex`). No other importer.
- **Tests.** `__tests__/nav-single-module.test.tsx` (each module alone: no rail/bar, kebab
  not hidden from md; Menu More links back, en/hi/hi-Latn; 0 and 2+ unchanged, kebab hidden
  from md), updated single-permission cases in `app-shell`, `notes-permission-gating`,
  `files-permission-gating`; e2e `e2e/nav-single-module.spec.ts` (guest re-shaped to a
  booking-only member at 1280 and 390 px, three locales; full-access guest unchanged).
## 2026-11-30 — Active business: one resolver, usable set, `samaroh_business` cookie

Groundwork for multi-business accounts (switcher and sign-in picker come
later); no visible change.

- **Defect fixed.** Four resolvers disagreed: `useBusiness` and
  `fetchBusinessContext` took the OLDEST visible business, `useMembership`
  (AppShell title, permissions) and the server `resolveLandingHref` took the
  OWNED one first. An owner of a newer business who was also a member of an
  older one saw their own business in the title while Booking, Expenses and
  Inventory read and wrote the older one. And a pending invitation makes its
  business row readable (shared migration 004 `businesses_select_invited`),
  so the "oldest" row could be a business the user cannot use.
- **One resolver.** `src/lib/business/activeBusiness.ts`
  (`listUsableBusinesses`, `pickActiveBusiness`, `resolveActiveBusiness`) is
  the only rule; `BusinessProvider` (mounted in the `(app)` layout) runs it
  for the shell and every section. `useMembership` and `useBusiness` keep
  their signatures and read the provider (they resolve standalone with the
  same rule outside it); BookingScreen passes the provider's resolution into
  `fetchBusinessContext`; `resolveLandingHref` calls the resolver with the
  request cookie (root page). Because the layout stays mounted, the provider
  re-resolves on every route change and on reconnect, as the per-screen hooks
  did on mount, stale-while-revalidate (no loading flash; an unchanged answer
  keeps its identity).
- **Usable set.** Live businesses the user owns (`owner_user_id`) or holds an
  ACTIVE, non-deleted `business_members` row in. Pending (including invites
  already linked to the user id by migration 004) and revoked rows never
  select a business and never grant permissions (the old
  `fetchBusinessContext` read the caller's member row without a status
  filter). Duplicate active rows for one business: the oldest decides.
- **Active business.** The `samaroh_business` cookie (Path=/, SameSite=Lax,
  1 year, Secure on https, not HttpOnly so the client switcher can write it)
  when it names a usable business; otherwise businesses the user owns
  (`owner_user_id`; a co-owner membership does not count) first, then by
  name (lower-cased UTF-16 order, id as tiebreak, identical on server and
  browser). With no cookie a rename can change the default. The cookie is only compared against the fetched usable set, never
  sent to the database, so a tampered or stale value falls back to the
  default; RLS remains the boundary.
- **Switching.** `setActiveBusiness(id, path)` sets the cookie and does a
  full reload (target parsed with `URL` and kept only when same-origin, so
  `/\host` and `//host` fall back to `/`), so per-screen state and the Drive
  folder memo reset. Unused by UI in this change. The Dexie outbox needs no
  drain: queued creates carry `business_id`, updates/deletes address a row
  id, and replay never consults the active business.
- **Unchanged.** Guest mode (the local client's seeded business is the only
  usable one; an account cookie is ignored) and the no-Supabase-env guard
  (null client → no session; the root page reads the cookie only when a
  client exists). No string or schema change. One landing change: a user
  whose only row is a pending invitation lands on `/booking` (no usable
  business) instead of `/menu` (which came from resolving against the
  invited business). The cookie is not cleared at sign-out yet (the sign-in
  picker step owns that); a later account only honours it when usable.

## 2026-10-25 — Hinglish (`hi-Latn`) as the third UI language

- **Locale tag & routing.** Shared `df242d0` adds `strings/catalog.hi-Latn.json`
  (1097 keys, full parity) and the `hi-Latn` guide language (shared
  `docs/hinglish.md` holds the tag decision, style guide and terminology).
  `routing.locales` is `['en', 'hi', 'hi-Latn']` (`localePrefix: 'always'`,
  routes `/hi-Latn/…`, NEXT_LOCALE cookie `hi-Latn`). `gen:i18n` discovers the
  catalog and emits `messages/hi-Latn.json`; nothing in this repo lists locales
  by hand except `routing.ts`. Locale detection on a pathname is a WHOLE-SEGMENT
  match (`src/i18n/pathLocale.ts`): `/hi-Latn/booking` is `hi-Latn`, never `hi`
  — the `startsWith('hi')` class of bug the shared doc warns about.
- **Document metadata.** `<html lang>` is the routed tag (`hi-Latn`). The
  next-intl middleware already sends `Link: …; rel="alternate"; hreflang=…` for
  every locale + `x-default`; `AlternateLinks` (mounted in the `[locale]`
  layout) mirrors them into the DOM as `<link rel="alternate" hreflang>` for the
  same page under each prefix (query string dropped — `?hl=`/`?action=` are view
  state). The web manifest is brand-only (`Samaroh`, non-translatable) and stays
  unlocalized; page `<title>` already comes from `common.app_name` per locale.
- **Language switcher.** Rows come from `routing.locales`; the own-script label
  key is `settings.language.name_<localeKeySuffix>` (`hi-Latn` → `name_hi_latn`
  = "Hinglish", identical in every catalog like `name_en`/`name_hi`). Selection
  is an exact tag match. The Settings row's secondary text uses the same suffix
  instead of a `locale === 'hi'` ternary; menu search indexes `name_hi_latn`.
- **Dates & numbers under hi-Latn = `en-IN`.** Hinglish users write dates and
  numbers as Indian English (Latin digits, "10 Jul 2026", "S M T…" weekdays,
  12-hour "2:30 pm", Indian grouping). ICU's own `hi-Latn` data romanises the
  Hindi names instead ("Ra So Ma…") and browser coverage of the tag is uneven,
  so every `Intl.*` call maps the UI locale through `intlLocale()`
  (`src/lib/format/intlLocale.ts`: `hi-Latn` → `en-IN`, others unchanged) —
  `booking/dates.ts`, ReportScreen, SyncStatusScreen — and `useAppFormatter()`
  (`src/lib/format/useAppFormatter.ts`) replaces next-intl's `useFormatter` at
  every call site (`createFormatter` with the mapped locale + provider time
  zone). Rupee amounts were already locale-independent (`formatAmount`). New
  formatting code must use these two entry points, never `useFormatter` or a
  raw `Intl.*(locale)`. Messages themselves (plural selection) still run under
  `hi-Latn`; placeholders/plural shapes are identical to `en` by catalog rule.
- **Help.** `HelpLang` is now `AppLocale`; `HelpStep` is `Localized & {keys?,
  platforms?}` so the guide's `'hi-Latn'` text keys type-check. Nothing else
  changed: the Help page, search, "Help for this screen" and `<link rel="help">`
  index guide text by `useLocale()`, so Hinglish works end to end
  (`https://itsluminous.github.io/samaroh-shared/help/hi-Latn/<screen>.html`).
- **Invoice.** PDF/text receipt follow the UI language already (labels via
  `t()`, dates via `formatDate(…, locale)`); Hinglish renders with the Latin
  glyphs of the embedded Mukta fonts (Devanagari coverage stays for `hi`).
- **Tests.** `__tests__/hinglish-locale.test.tsx` (routing/segment detection,
  bundle parity + Latin-script guard, switcher exact-match + navigation,
  Settings row, `intlLocale`/`useAppFormatter`/booking dates, Help search +
  rel=help, receipt), `__tests__/middleware-locales.test.ts` (node env: all
  three prefixes served, hreflang Link header, cookie-driven root redirect),
  `help-page.test` and `catalog-parity.test` loop/assert the third locale;
  Playwright `e2e/hinglish.spec.ts` (switch → `/hi-Latn`, lang/hreflang,
  guest booking page in Hinglish, Help in hi-Latn), `help.spec`/`shell-nav.spec`
  run for all `LOCALES`.

## 2026-10-23 — In-app Help from the single-source guide (Android parity)

- **Source.** `shared/help/guide.json` (shared commit `f5cdcba`, schema v1:
  screens → tasks → steps in en + hi, `deepLink` ids resolved by
  `help/routes.json`, optional `permission` / `platforms`) is the ONLY source
  of help text. `npm run gen:help` (`scripts/gen-help.mjs`) runs the shared
  validator and copies `guide.json` + `routes.json` into the git-ignored
  `src/generated/help/` — the help counterpart of `gen:i18n`; `npm run gen`
  (predev/prebuild/pretest) runs both. No help prose lives in this repo.
- **Entry points.** Menu home gets a Help row titled by the shared
  `common.menu.help` key (the same key Android's Menu/kebab entry uses — added
  to the BASE catalogs in shared `7a0bf0f`, not a fragment, so neither app can
  re-declare it); web-only Help copy (`menu.help.*`) lives in the `web-menu`
  fragment. Menu search indexes the row. The title bar carries a contextual
  "Help for this screen" `?` button (`menu.help.for_this_screen`) that opens
  `/menu/help?hl=<screenId>`; Android puts this entry in its kebab, but the web
  kebab is a direct link to Menu by owner decision (2026-09-29), so the web
  entry is its own button immediately left of the kebab on every width (the
  kebab stays the last toolbar control). Hidden on the Help page itself.
- **Page.** `/menu/help` (`HelpScreen`) renders the guide in the UI language
  (`useLocale`) as sections per screen (`id="hl-<screenId>"`, so the shared
  `useHighlightParam` scrolls/tints the section from `?hl=`), tasks as
  collapsible rows with a step-count chip and the steps as a real `<ol>`
  (numbering = order). Search is case-insensitive substring over screen
  title/summary, task titles and step text in the current language, with the
  shared fuzzy matcher as a typo fallback on task titles; matches render
  expanded. Each section links to its public GitHub Pages page
  (`site.pagePattern`) for sharing with someone who is not signed in.
- **Visibility.** Web-platform entries only (android-only screens/tasks/steps
  never render); permission-gated screens/tasks are HIDDEN, never greyed, for
  a positively resolved non-owner lacking the capability (`canSeeHelpEntry`;
  an unknown key hides rather than fails open). Degraded modes (Supabase
  unconfigured, guest, membership loading/errored) fail open exactly like the
  nav chrome (`visibility.ts`) — guest mode is the local owner anyway.
- **"Show me".** Per task, navigates to `resolveWebRoute(task.deepLink)`:
  routes.json's web path with `{arg}` segments dropped (the guide cannot know
  the booking/party/item, so the parent list opens). Where Android opens a
  sheet the web opens the same dialog: `SHOW_ME_ACTIONS` appends `?action=`
  (`booking/form` → `new_booking`, `expenses/add_party` → `add_party`,
  `booking_calendar/block_dates`, `inventory_stock/update_stock`,
  `inventory_masterlist/add_item`); the owning screens consume it once via
  `useActionParam` (window.location, not `useSearchParams`, same reasoning as
  `useHighlightParam`), only when the member holds the capability, and strip
  the param from the URL so reload/back does not reopen it. A task whose route
  is `null` on the web shows no button (none exist today; the test guards it).
- **Metadata.** `HelpLink` (in `AppShell`) renders `<link rel="help">` to the
  public guide page of the current screen (`screenIdForPath`, index when the
  route has no section) in the UI language — React 19 hoists it to `<head>`.
- **Tests.** Jest `src/lib/help/__tests__/guide.test.ts` iterates the real
  guide: every deepLink is a routes id, every web-platform deepLink resolves,
  `{arg}` stripping, Show me actions, owner/viewer/booking.view filtering,
  en/hi search + fuzzy, every web route maps to a screen id, URL builders;
  `__tests__/help-page.test.tsx` renders en + hi (title, every section/task,
  ordered steps, no cross-language leakage, public links), Show me hrefs,
  hide-not-grey for a member, fail-open, search/clear, `?hl=` highlight, the
  Menu row (position Members → Help → About), the shell button per route +
  `rel=help`, no button on the Help page. Playwright `e2e/help.spec.ts`:
  en/hi Menu → Help with all sections + search + rel=help; title-bar button
  lands on the section in viewport; guest Show me opens the add-booking form
  and consumes `?action=`.

## 2026-10-14 — Booking card: action row is a sticky footer of the drawer (Android ADR-107 parity)

- **Bug.** `BookingDetail` is a bottom `Drawer` whose paper (`maxHeight: 88vh`,
  `overflowY: auto`) is the scroll container. With long `bookings.notes` plus a
  payment history plus an expenses history the action `Stack` (Edit, Record
  payment, Record expense, Invoice, Share, Cancel booking) sat at the very end
  of the body, so on a phone the primary actions were below the fold until the
  user scrolled the whole card. Android had the same defect in its M3 sheet
  (actions *unreachable*, not merely below the fold) and fixed it with a
  scrolling-body / pinned-footer scaffold (ADR-107).
- **Decision.** The action `Stack` becomes `position: sticky; bottom: 0` inside
  the drawer paper (`data-testid="booking-detail-actions"`): the body scrolls,
  the action row stays at the bottom edge and is tappable without scrolling.
  Negative horizontal/bottom margins + matching padding stretch the opaque
  `background.paper` strip (with a `divider` top border) across the body's own
  `p: 2.5 / pb: 3` padding so scrolled rows never peek through beneath it. DOM
  order is unchanged (footer still last), so keyboard/tab order and screen
  readers see the same sequence as before; `zIndex: 1` keeps it over content.
  The cancelled card's Restore/Delete pair lives in the same sticky strip.
- **Tests.** Jest `__tests__/booking-detail-sticky-actions.test.tsx` (sticky +
  bottom 0, every primary action inside the strip, 6 payment rows + 5 expense
  rows rendered, footer after the histories in DOM order); Playwright
  `e2e/booking-detail-long.spec.ts` (360×640 guest mode, 18 notes lines: Record
  payment in viewport before any scroll while the audit line is not, still in
  viewport after scrolling the body to its end, bottom edge inside the viewport,
  and the pinned button opens the Record-payment dialog; screenshots under
  `test-results/booking-detail-long/`).

## 2026-09-25 — Tombstoned names never block re-creation (shared migration 008)

- **Bug.** Deleting a party (or master item) and adding one with the same
  name again was rejected server-side with PostgREST 409 / Postgres `23505`
  on `parties_business_id_name_key` / `master_items_business_id_name_key`
  (owner report; reproduced with live probes on 2026-09-25). The 001
  baseline declared `unique (business_id, name)` as a plain NON-PARTIAL
  constraint, so a soft-deleted row kept owning its name forever, while both
  clients dedup against LIVE rows only and mint a fresh id for a re-created
  name. `note_tags` / `event_types` already used partial indexes.
- **Server contract (shared `008_live_name_uniqueness.sql`).** Both plain
  constraints are replaced by partial unique indexes
  `(business_id, lower(name)) WHERE deleted_at IS NULL`
  (`uq_parties_biz_name`, `uq_master_items_biz_name`) — uniqueness over LIVE
  rows only, CASE-INSENSITIVE (stricter than before for mixed-case twins; the
  migration pre-checks live data and aborts listing any collision — the live
  DB had none).
- **Client contract (unchanged, now pinned).** This app never resurrects a
  tombstoned id: `createParty` / `createMasterItem` / `createTag` /
  `createEventType` always insert a new UUID. Every duplicate-steering source
  is LIVE-only (`fetchParties`, `fetchMasterItems`, `fetchNotesData().tags`,
  `fetchEventTypes` all filter `.is('deleted_at', null)`) and the dialogs'
  exact-duplicate checks are case-insensitive (`toLocaleLowerCase()` /
  `normalizeTypeLabel`) — matching `lower(name)` server-side. New
  `__tests__/live-name-steering.test.ts` pins all four sources against the
  guest local client (delete → re-create with a new id → only the live row
  steers).
- **Self-healing.** Outbox items that failed with 23505 are plain inserts
  with fresh ids; once 008 is applied the next replay succeeds. No client
  change needed beyond the regression test and this ADR.

## 2026-09-11 — Notes checklist permission split (shared migration 007) + strike parity

- **Two new notes permission keys** (shared `permissions-schema.json` +
  migration `007_notes_fine_perms.sql`, submodule bumped to `84adc7d`):
  `notes.view_checklists` (see checklists) and `notes.toggle_checklist`
  (tick items without full edit). Both INHERIT when absent — the client
  normalizes exactly like the DB's `has_notes_perm`:
  `coalesce(view_checklists, view, false)` and
  `coalesce(toggle_checklist, edit, false)`; an explicit `false` never
  falls through to the parent key (`NOTES_INHERITED_ACTIONS` in
  `lib/permissions/permissions.ts`). Presets materialize the inherited
  value (Viewer/Staff get `view_checklists`, Manager also
  `toggle_checklist`) so pre-007 preset blobs still round-trip through
  `matchingPreset`.
- **Enforcement (defense-in-depth mirror of the RLS split):** without
  `view_checklists`, `kind='checklist'` rows are filtered out client-side
  (`scopedNotes`) — gone from the grid, search, tag scopes and the
  manage-tags linked-note counts; the create-checklist FAB needs `create`
  AND `view_checklists` (creating a row you can't see would strand it).
  Checkbox toggles (card inline + dialog view mode) are gated on
  `edit OR toggle_checklist` — edit implies the toggle server-side even
  when `toggle_checklist` is explicitly false.
- **Toggle-only write path.** Ticking an item now pushes a patch of
  `checklist` + `updated_by` only (`toggleNoteItemDone`), never the full
  note payload: the 007 guard trigger rejects anything wider from members
  holding only `toggle_checklist` (item ids/texts/order are pinned; only
  `done` flags may change). The checklist is deliberately NOT re-sanitized
  on this path — dropping blank items would change the array and trip the
  guard's same-length/same-items check. The permission matrix editor gains
  the two rows automatically from `PERMISSION_MATRIX` with the shared
  labels (`notes.permission.action_view_checklists` /
  `action_toggle_checklist`).
- **Strike parity.** Checked items already struck (line-through + dimmed)
  on card previews and the dialog's view mode; the dialog's EDIT mode
  (`ChecklistEditor`) now strikes them too. Verified the dialog reflects a
  toggle instantly (the popup derives its note from screen state, so
  `patchNoteState` re-renders it — no stale-checkbox issue like Android's).

## 2026-09-11 — Checklist rows: pointer-events drag replaces HTML5 dnd; items non-editable

- **HTML5 drag-and-drop replaced with a pointer-events drag on the whole
  row.** The previous editor's HTML5 `draggable` reorder never fires on
  touch browsers (mobile Chrome/Safari generate no `dragstart` from touch
  gestures), so the primary audience couldn't reorder at all. The editor now
  drives `pointerdown/move/up` itself (`ChecklistEditor` +
  `_lib/rowDrag.ts` pure state machine):
  - *touch*: ~400 ms long-press picks the row up; moving beyond an 8 px
    slop before the timer cancels the press, and rows keep
    `touch-action: pan-y`, so normal scrolling works until pickup. After
    pickup a non-passive `touchmove` listener `preventDefault()`s so the
    browser never starts a scroll pan (which would `pointercancel` the
    drag). The long-press context menu is suppressed while a press is live.
  - *mouse/pen*: press-and-move picks up without delay (≥3 px, no hold).
  - *visuals*: the lifted row gets shadow + `scale(1.02)` and follows the
    pointer via `translateY`; neighbors slide out of the way with 150 ms
    transform transitions; the target slot comes from midpoint crossing
    (`targetIndexFor`) and commits on release via `moveChecklistItem`.
  The drag-handle icon and `draggable` attributes are gone — the whole row
  is the handle. Verified for real in Playwright with BOTH input modes:
  mouse press-and-move, and CDP `Input.dispatchTouchEvent` long-press drag
  at a mobile viewport (`e2e/notes-checklist-drag.spec.ts`) — the exact
  case HTML5 dnd failed — plus a quick-swipe negative (no reorder).
- **Checklist items are non-editable once added (owner simplification).**
  Rows are checkbox + plain text + a small remove cross; the single
  "Add item" field at the bottom appends on Enter and keeps focus for the
  next item. To change an item's text: remove and re-add. No new strings —
  the existing `notes.editor.checklist_add` / `checklist_remove` keys cover
  the editor.

## 2026-09-11 — Top bar drops the language switcher; note popup pin-in-create + drag reorder

- **Language switcher removed from the app-bar (Android parity).** The
  Settings section owns language selection: full-screen picker at
  Menu → Settings → Language (each language in its own script), reachable
  from the settings row AND menu search (`language` entry with
  `name_en`/`name_hi` keywords). The redundant top-bar `<Select>`
  (`LocaleSwitcher`) is deleted; the freed toolbar width goes to the
  business-name title, which keeps its shrink-to-fit + ellipsis behavior
  unchanged (`useFitText` measures whatever width the flex row grants).
  The `common.language.*` catalog keys stay (shared contract; Android may
  still use them).
- **Note popup: pin available while creating/editing (ADR-077 parity).**
  The pin toggle in the popup header now also renders in edit/create mode,
  buffered into the save payload (`NoteInput.pinned`) rather than persisted
  immediately; view mode keeps the immediate `onTogglePin`. Re-entering
  edit resyncs the buffer from the note.
- **Checklist drag reorder (edit mode).** Plain HTML5 drag-and-drop on the
  editor's checklist rows (drag-handle affordance, state-carried source
  index, `moveChecklistItem` pure helper) — no library, no new strings; the
  handle icon is decorative (`aria-hidden`) since the drop targets are the
  rows themselves. Keyboard reordering is deliberately out of scope for
  now (Android exposes move-up buttons; web parity for a keyboard path can
  follow if requested).

## 2026-09-11 — Settings permission parity: read-only business profile, discard confirm

- **Business profile is visible to every member, editable only with the
  gate.** Owner / `settings.manage_business` keep the editor form; everyone
  else now gets a READ-ONLY display card (same fields as plain text, no save
  button, no logo-edit hint — write affordances hidden, not disabled,
  matching the Android read-only variant). Previously the card was hidden
  outright for non-editors. The menu-search `business` entry is therefore
  ungated again; the `event_types` entry keeps the manage gate.
- **Event-types direct URL shows the no-access state.** Without the manage
  gate the screen used to render a blank page (`null`); it now renders the
  same localized `common.permission.no_access_*` state as `SectionGuard`.
  The settings row stays hidden; RLS remains the enforcement.
- **Outbox discard requires confirmation.** An RLS-rejected (`error`) or
  LWW-lost (`conflict`) queued change exists only on this device, so the
  sync-status Discard button now opens a localized confirmation dialog
  (new `settings.sync.discard_confirm_{title,message}` keys in the shared
  `web-menu` fragment) before dropping the item.

## 2026-09-10 — NOTES section (Keep-style parity) + marker conflict fix

- **Conflict warning counts booking-kind only** (cross-platform parity).
  `findConflicts` takes an optional `isMarkerType(eventType)` predicate;
  the booking screen passes `presetKindForType(presets, …) === 'marker'` on
  the create/edit overlap check AND the restore-path recheck, so marker-kind
  bookings (Lagan/Tilak day indicators — calendar highlights, not hall
  occupancy) never inflate the non-blocking warning count. Without the
  predicate the function keeps its legacy count-everything behavior.
- **Notes module (shared migration 005).** 5th nav entry (`/notes`, label
  from `notes.nav.tab`), gated on the new `notes` permission module
  (view/create/edit/delete — no amounts, so no `view_amounts` key; presets:
  Viewer=view, Staff=+create, Manager=all). Route guarded by
  `SectionGuard module="notes"`; the permission editor renders the notes
  group's labels from the notes fragment (`notes.permission.*`) because its
  `action_delete` means "Delete forever" (Trash purge), not tombstone-delete.
- **Purge = tombstone.** "Delete forever" and the load-time 30-day trash
  sweep set `deleted_at` (sync tombstone, per the 005 header) rather than
  hard-DELETE; both are client-gated on `notes.delete` (RLS-wise they are
  UPDATEs under `notes.edit` — same convention as bookings). The sweep runs
  best-effort on Notes load only for members holding `notes.delete`.
- **Composite-PK outbox support.** `note_tag_links` has no `id` column
  (PK note_id+tag_id, matching the server): the outbox layer gained an
  optional `match` locator (per-column `.eq` filters) for updates and an
  `entityId` override for inserts; replay idempotency rides on the natural
  key's 23505. The guest Dexie store (v3 schema bump adds notes/note_tags/
  note_tag_links) keys that one table by the compound `[note_id+tag_id]`,
  and the local client resolves duplicates/deletes through the same map.
  Untag tombstones the link row; retag clears `deleted_at` on the SAME row.
- **Checklists are one jsonb blob per note** ({id,text,done} array, LWW as a
  unit — 005's documented model); inline card toggles and the popup editor
  both write through `updateNote`. Share uses the Web Share API with a
  clipboard fallback (`notes.action.share_copied` snackbar).

## 2026-08-28 — Amounts visibility (`view_amounts`) masking

- **Schema exception (shared contract).** The per-module `view_amounts` keys
  (booking/expenses/inventory/reports) default to TRUE when absent —
  `normalizePermissions` masks only on explicit `false`; every other action
  stays explicit-true-only. Viewer/Staff/Manager presets leave it true.
- **Masking, not hiding.** Amounts render as the symbol-only mask ₹••• via
  the shared `MaskedAmount` component (screen-reader label
  `auth.permissions.amount_hidden_a11y`, no visible localized string).
  `maskAmount()` covers interpolation sites (chips, snackbars, message
  templates). Surfaces: booking summary card / detail / payment history,
  expenses totals + balances + entry amounts, inventory values + unit prices
  (quantities stay visible). Amount ENTRY forms are not masked — typing an
  amount requires seeing what you type.
- **Beyond the enumerated surfaces (leak-closure).** The agenda/day-chooser
  booking rows' due chip and the WhatsApp reminder's due figure use the same
  mask — leaving them visible would defeat the booking masking entirely. The
  invoice buttons are hidden without `booking.view_amounts` (an invoice IS
  amounts).
- **Reports.** With `reports.view_amounts=false` the reports home lists only
  the amount-free reports (occupancy, collection); direct URLs to money
  reports render the existing localized denied state (`isMoneyReport` in
  `src/lib/reports/types.ts`). As with all permission UI, RLS stays the real
  boundary — masking is UX parity, never security.

## 2026-08-28 — Permission UI sweep: nav visibility, route guards, write gates

- **Nav visibility (§3, Android parity).** Modules without `<module>.view`
  disappear from BOTH the desktop left rail and the mobile bottom nav
  (`AppShell` filters on `useMembership`); Menu is always visible. The locale
  root redirect resolves membership server-side (`resolveLandingHref`) and
  lands on the first visible section in nav order, `/menu` when none.
- **Route guards, not middleware.** Direct-URL access to a viewless section
  renders the localized no-access state (`SectionGuard`, new shared
  `common.permission.no_access_*` keys in the `web-perms` fragment) instead
  of the screen. Guarding stays client-side because permissions live behind
  the same guarded client the screens use (guest mode included); RLS remains
  the real enforcement — the guard is UX parity, never security.
- **Fail-open chrome.** Every degraded mode (Supabase unconfigured, guest
  mode, no session, no business, membership loading) shows the full nav and
  passes guards: the hermetic build/e2e contract requires the app to work
  without Supabase, guests are owners of their local business, and the
  screens already render their own empty states.
- **Write affordances are hidden, not disabled** (matching the Android app
  and the existing masterlist/booking gates): expenses gave/got entry bar
  (`create`), ledger-row edit → plain rows (`edit`), entry delete
  (`delete`), add/edit party + business-related pill (`manage_parties`),
  inventory record-transaction FAB (`create`). The business-related pill is
  the one deliberate "disabled" exception: it doubles as a status display,
  so it stays visible read-only.

## 2026-08-28 — Non-translatable catalog entries pass through gen-web

- The shared catalog's entry shape gained an optional `"translatable": false`
  flag for data-like values (URIs, technical identifiers) that live only in the
  canonical `en` catalog (a `hi` entry for one is a validation error; see
  `shared/strings/README.md` and samaroh-android ADR-034). `gen-web.mjs` copies
  the `en` value into **every** locale's messages file, so `useTranslations`
  lookups never miss regardless of locale. No web code changes were needed;
  first entries are `menu.about.donate_upi_uri` and `menu.about.source_code_url`
  (currently Android-consumed — the web About page keeps its own repo URL).

## 2026-08-26 — WW-2: Menu, Reports, PWA/outbox, e2e, Vercel

- **Service worker: hand-rolled, not next-pwa/Workbox.** `next-pwa` is not
  maintained against the App Router and Workbox would add a build-time
  dependency for ~60 lines of logic. `public/sw.js` implements exactly the
  spec's web contract (§1.2): network-first navigations with cache fallback
  (read-only offline cache) and cache-first hashed assets. It never touches
  POST/PATCH traffic or cross-origin (Supabase) calls — queued writes are the
  Dexie outbox's job (`src/lib/outbox/`). Registered in production builds only.
- **Offline writes (web scope).** The §8 outbox semantics are mirrored for the
  mutations a user can meaningfully perform offline: booking create/edit/
  cancel/payment/date-blocks, expense entries/parties, inventory *add*
  transactions. Ops carry client UUIDs (idempotent replay), FIFO order, and a
  `base_updated_at` LWW guard; losers become visible `conflict` entries on
  Settings → Sync status, never silent drops. Online-only by design:
  inventory *remove* (needs a live read of open FIFO lots), member/business
  admin, storage uploads and invoice-number assignment (server-side counter).
  Reads stay online-backed (spec: web offline is *read-only cache + queued
  writes*, not a full local database).
- **Reports interpretation (§4.4).** Date filter = booking overlap with the
  range (start-month attribution for revenue); "profit" is cash-basis
  (payments received minus `paid` ledger entries, `received` entries count as
  income); "collection efficiency" clamps early settlements to 0 days;
  CSV export only on web (PDF export remains Android's share flow; the web
  counterpart is `Download CSV` per the shared catalog).
- **Web Settings scope.** Reminders, backup scheduling and dynamic color are
  Android-platform features (DataStore / WorkManager / Material You A12+) and
  are not shown on web. Google account linking renders as a stub row in the
  "not configured" state until a Google OAuth client is provisioned
  (deployment concern, see README → Deploying).
- **Playwright e2e runs hermetically** against a production build started
  without Supabase env vars (guarded client contract). The authenticated
  booking-calendar spec activates only when `E2E_SUPABASE_URL`,
  `E2E_SUPABASE_ANON_KEY`, `E2E_EMAIL`, `E2E_PASSWORD` are provided. CI keeps
  the e2e job separate from the required quality gate (promote once stable).
- **Email sign-up + first-run business creation (web).** The sign-in page gains
  a sign-up mode (Supabase `signUp`; ≥6-char client check mirrors the GoTrue
  default). With email confirmation enabled the app shows a localized
  confirm-email notice and returns to sign-in; duplicate emails are detected
  via the obfuscated empty-`identities` response. After the first
  authenticated session with no visible business, the same screen collects
  business name/type/address/owner and inserts the `businesses` row
  (`owner_user_id = auth.uid()`, per the 002 RLS insert policy) plus the
  active owner `business_members` row (allowed because `is_owner()` checks
  `businesses.owner_user_id` directly) — no schema/RLS change was needed.
  Suggested business types are localized labels stored as free text
  (`business_type` column contract).
- **Guest mode (web).** "Continue offline" on the sign-in page sets the
  `samaroh_guest` cookie (middleware lets it through route protection) and
  swaps `createClient()` to a Dexie-backed local client implementing the
  PostgREST query subset the app uses — feature screens run unchanged and no
  data leaves the device. A persistent banner (all app screens, incl.
  reports) states the this-device-only scope with a sign-in CTA. The outbox
  never queues or replays against the local client (queued writes belong to a
  signed-in session). A real session supersedes guest mode; local guest data
  stays on-device and is NOT migrated to the account (revisit post-Wave-2 if
  demanded). Strings live in the shared `web-auth` fragment.
- **Personal parties & report totals (web, mirrors Android).** `parties` gains
  `business_related boolean not null default true` (shared migration
  `004_party_business_flag.sql`). The add-party dialog asks
  "Associated with {business}?" as a yes/no pill (default yes); the flag is
  editable from the party ledger header and personal parties carry a
  "Personal" tag on rows. Personal-party ledger entries are excluded from the
  Expense summary and Profit reports in both directions and surface in a new
  "Personal expenses" report (monthly + by-party, date-range filtered, CSV).
  Every tabular money report now ends in a TOTAL row on screen and in the CSV
  (profit: total income/expense/net). CSV exports switched to
  machine-readable cells: plain decimal rupees with two decimals (no ₹, no
  digit grouping) and unambiguous dates (`yyyy-mm` months, `yyyy-mm-dd`
  dates); the on-screen tables keep locale formatting. **Deploy ordering:**
  the server column only exists once the owner applies migration 004
  (`supabase db push`) — apply it BEFORE deploying this app version, since
  the app selects/writes `business_related`. Reads still normalize a
  missing/null value to `true` (pre-flag guest-mode rows).
- **Booking colors (web, shared contract).** `bookings` gains a nullable
  `color text` column (shared migration `005_booking_color.sql`) holding a
  key from the new `shared/booking-colors.json` 16-swatch palette
  (`{ key, hex, on_hex, label_key }`, all pairs WCAG AA). NULL = default
  themed (purple) look. The booking form shows a "Colour" swatch picker
  (Default + 16, localized aria-labels from `booking.color.*`, selected
  ring). Rendering: calendar pills/spanning bars use the palette hex with
  its `on_hex` text; tentative bookings KEEP the outlined-amber treatment
  regardless of color; agenda rows show a color dot and the detail drawer a
  color-name chip. Unknown keys (newer contract than app) degrade to the
  themed default. **Deploy ordering:** apply migration 005 to the live
  Supabase project (`supabase db push`) BEFORE deploying this app version —
  writes include `color` and would fail against the old schema. Reads are
  tolerant either way: booking selects switched to `select('*')` and a
  normalizer maps an absent/missing `color` to null (also covers legacy
  guest-mode Dexie rows).
- **DB-backed event-type presets (web, shared migration 006).** Event types
  become per-business, user-managed rows in the new `event_types` table
  (plain-text `label`, emoji `icon`, optional `color` booking-palette key,
  `sort_order`, soft delete; RLS: members read, `settings.manage_business`
  writes). The booking form's type dropdown reads the LIVE presets (in
  sort_order) plus the free-text "Custom" option; saving SNAPSHOTS the
  preset's label/icon into `bookings.event_type`/`event_icon`, so renaming or
  deleting a preset never rewrites existing bookings. Type-default colour now
  resolves from the business's presets — label match (caseless, and
  underscore/space-insensitive to bridge legacy pre-006 built-in KEYS like
  `room_booking` to seeded labels) → the preset's colour key → palette hex;
  legacy keys with no matching preset keep their static contract default;
  everything else falls back to the themed purple. Seeding: the migration
  backfills existing businesses (English labels); NEW businesses are seeded
  client-side from `shared/event-types.json` at creation, labels resolved in
  the creator's locale — in the sign-up flow (best effort, never blocks
  sign-up) and in the guest bootstrap (Dexie store v2 adds an `event_types`
  table for full guest parity). Management UI: Menu → Settings → Event types
  (owner or `settings.manage_business`) with add/edit (duplicate-name
  validation, emoji input, shared 16-swatch picker where Default = themed),
  soft delete with a bookings-keep-their-snapshot confirmation, and up/down
  reordering (renumbers `sort_order`). **Deploy ordering:** apply migration
  006 (`supabase db push`) BEFORE deploying this app version. Reads are
  tolerant either way: `fetchEventTypes` returns null on failure and the
  booking form/colour chain degrade to the static `event-types.json`
  template; only the manage page and seeding need the table to exist.
- **Events view + day chooser (web, Android parity).** The Booking tab gets a
  month-grid ↔ events-view toggle in the calendar overflow menu (now visible to
  all members; the Block-dates entry inside stays edit-gated). Events view
  replaces the grid + monthly agenda with ONE list of ALL bookings grouped by
  start date, opening anchored on today — scroll up loads the past, scroll down
  the future. Fetching is WINDOWED (`src/lib/booking/agenda.ts`): 50-row pages
  keyed on `start_date` only (works on both PostgREST and the guest Dexie
  client), advancing the cursor to the boundary date inclusively and deduping
  by id so ties across page borders are never lost; a full page of known rows
  turns the cursor strict to guarantee progress. Payments load per page for the
  due/paid chips; a detail-drawer mutation re-reads only the loaded date range
  so the scroll window survives. Rows are background-tinted by the resolved
  booking colour (explicit `bookings.color` → event-type preset default →
  themed primary tint; tentative keeps the distinct amber outline; cancelled
  struck through + dimmed) via the shared `BookingRow`, now also used by the
  monthly agenda and the new day chooser. The chosen view persists per device
  in `localStorage` (`samaroh_booking_view`). Day-tap behaviour changed:
  a date with ANY bookings (even one) opens a chooser dialog listing that
  day's bookings plus a final create-gated "Add new event" row that opens the
  add form prefilled with the date; empty dates still open the form directly
  (routing in `dayTapAction`, §4.1).
- **PDF invoices are emoji-free everywhere (owner decision).** The pdf-lib
  renderer already dropped pictographs from text runs as a font limitation;
  this is now the contract: NO emoji anywhere in the PDF — title, event line,
  names, notes (the shared `invoice/layout-spec.md` is being updated to say
  so; the event icon still renders in the text-receipt variant). `stripEmoji`
  (`src/lib/invoice/pdf.ts`, applied to every drawn run) was widened to also
  drop emoji COMPONENTS that `Extended_Pictographic` alone misses — skin-tone
  modifiers, flag pairs (Regional_Indicator), subdivision-flag tag chars —
  without touching digits, ₹ or Devanagari; the notes-column clamp now
  measures the stripped text it actually draws. Contract test: capture every
  `PDFPage.drawText` run under emoji-laden inputs and assert none contains a
  pictograph (`__tests__/invoice-pdf.test.ts`).
- **Immediate outbox replay on enqueue (web, Android sync-engine parity).**
  Previously a mutation that fell back to the outbox while the browser was
  ONLINE (transient fetch-level failure) sat queued until the next `online`
  event or app load. Now every enqueue through the data layer
  (`insertWithOutbox`/`updateWithOutbox`) schedules a DEBOUNCED (500 ms)
  `replayOutbox` run via `scheduleImmediateReplay` (`src/lib/outbox/outbox.ts`)
  — online only (`navigator.onLine === false` skips; the reconnect listener in
  `OutboxSync` owns that case), guest local client refused, bursts collapse
  into one run, and the existing re-entrancy guard still serialises runs. If
  the network is genuinely down the run stops on the first network error and
  items stay queued (no retry storm — the trigger fires per enqueue, not on a
  timer loop).

- **Join step on sign-in (invite acceptance).** `continueAfterAuth` previously
  routed on mere BUSINESS visibility (`businesses` select): a user with no
  visible business always fell through to create-business, so an invited user
  could never join — and once the invited-select RLS lands (shared migration
  004), an invited-but-not-active user WOULD see the business row and be routed
  into an app with no usable access. Routing now decides on MEMBERSHIP: active
  membership or owned business → app; pending invitations (`business_members`
  status `invited`, scoped by RLS to the caller) → a join step listing them;
  else create-business. Accepting activates the caller's own row server-side
  (self-activation policy, shared migration 004) and only a confirmed
  activation (or an already-active row — signup auto-activation race) enters
  the app; a refused activation surfaces `onboarding.join.accept_failed`.
  Mirrors the Android flow (samaroh-android ADR-037); reuses the shared
  `onboarding.join.*` keys.

- **Marker-kind event types (event_types.kind, shared contract).** `kind`
  ('booking' | 'marker'; absent → 'booking') carries through the preset model,
  the seed template (server AND guest Dexie via `buildEventTypeSeedRows`), the
  manage page (pill-row selector + list badge) and the static fallbacks. Web
  interpretation of "month cells show only booking-kind colour/icon when both
  kinds share a date": the month grid draws each booking as its own pill, so a
  MARKER booking's pill is suppressed when EVERY date of its span also has a
  live booking-kind booking (`visibleCalendarBookings`,
  `src/lib/booking/calendar.ts`); partially covered or marker-only spans keep
  their pill, and the day dialog always lists everything. Analytics: the
  event-type breakdown excludes marker-kind bookings from counts and revenue
  (`eventTypeBreakdown(bookings, isMarker)`) with the
  `reports.event_types.marker_note` footnote when any were excluded. Kind
  resolution for stored snapshots: live preset label match → static contract
  key (legacy pre-006 bookings) → 'booking'.

- **Marker bookings carry no payment status (parity with Android).** A
  marker-kind booking shows no total/deposit/paid/due, no payment history and
  no record-payment/invoice actions on the detail drawer; agenda/month rows
  show no due or fully-paid chip; the month summary's Received/Pending
  exclude them by KIND (`monthMoneySummary`, `src/lib/booking/due.ts`) — not
  by amount, so legacy nonzero snapshots stay excluded. The booking form
  hides the amount fields (total/deposit/advance + due preview) while a
  marker-kind preset is selected (typed values persist in state and reappear
  on switching back) and FORCES total/deposit/advance to 0 on save, add and
  edit alike. Money reports need no marker filter beyond the event-type
  breakdown: with amounts forced to 0 and payment recording blocked, markers
  contribute nothing to revenue/dues/collection (unit-verified); occupancy
  and the sources breakdown intentionally keep them (matches the recorded
  Android analytics scope above).

- **Membership resolution hardening (owner report: "no member management").**
  The Members entry was always routed (`/menu/members`) and linked from Menu
  home — but the `isOwner` gate in `useMembership` (a) validated the session
  against the auth server (`auth.getUser()`) on every mount, so a flaky
  network silently hid owner-only UI, and (b) gated on `businesses[0]` (oldest
  created), the wrong business for a user who is also a member of someone
  else's. Now: local-session-first (`auth.getSession()`, no network;
  `getUser()` stays as the guest-local-client fallback — RLS enforces the real
  boundary) and owned-business preference (`find(owner_user_id === uid)` before
  `[0]`), mirrored in the server-side `resolveLandingHref`.

- **Attachment viewing opens Google Drive directly; guest chips are always
  pending.** Ledger attachment chips with a `drive_file_id` are plain links to
  `https://drive.google.com/file/d/{id}/view` in a new tab (`rel="noopener"`,
  tooltip says it opens in Drive) — no proxy/preview layer, because Drive is
  the authoritative file store (schema §expense_attachments) and the user's
  browser is signed into the owning Google account, which is what authorizes
  the view. Pending chips (`drive_file_id` null) render disabled with a
  localized "not uploaded yet" tooltip. Guest mode falls into the pending path
  by construction: the Dexie store keeps attachment METADATA only (no blobs,
  see `localDb.ts` / `insertAttachments`), so there is never a local object
  URL to show and we deliberately do not build blob storage for it.

- **Cancelled bookings: Restore + permanent Delete replace the dead-end.**
  Previously a cancelled booking's detail drawer offered no way forward (Cancel
  hidden, nothing in its place) while still exposing invoice generation. Now the
  drawer swaps the action set: **Restore booking** (gated on `booking.edit`)
  transitions the status back to **Confirmed** — the pre-cancellation status is
  not stored anywhere (schema freeze: no prior-status column, and adding one is
  a contract change), so Confirmed is the deterministic target; no Android
  decision to the contrary was published in shared/docs at implementation time.
  Restoring checks overlaps afterwards and shows a **non-blocking** snackbar
  warning when the dates meanwhile gained other active bookings (same
  halls-can-host-multiple-events stance as the form's conflict popup); a failed
  overlap check (offline) degrades to the plain "restored" message. **Delete
  permanently** (gated on `booking.delete`) applies the shared soft-delete
  tombstone (`deleted_at`, via the outbox-aware layer — never a hard delete)
  behind a localized confirmation dialog; every read filters
  `deleted_at IS NULL`, so the booking and its payment history leave all views.
  Payment-recording and invoice actions are hidden on cancelled bookings
  (invoice previously leaked through) — an invoice is a live financial
  document (Android parity). New keys live in the `web-booking` shared
  fragment (`booking.card.action_restore_booking`, `restored`,
  `restore_conflict_warning`, `action_delete_booking`, `delete_confirm_*`,
  `deleted`).

- **Inventory units come from the shared catalog (`shared/units.json`).** The
  hardcoded four-entry list in `_lib/units.ts` is replaced by a binding to the
  canonical grouped catalog introduced by the Android track (same
  single-source-of-truth pattern as `shared/event-types.json`): 20 wire values
  across Count/Weight/Liquid/Distance groups plus the special free-text Custom
  entry. Wire values are the exact strings stored in `master_items.unit`; the
  original values (`pcs`, `qty`, `kg`, `litre`) and free-text custom are frozen
  for compatibility, and any stored string matching no wire value renders
  verbatim as a custom unit. The master-item dialog dropdown renders groups in
  file order with localized `ListSubheader` headers and Custom last; all unit
  display surfaces (master list, stock list, item detail, transaction dialog)
  resolve wires through the catalog's `label_key`s (`inventory.masterlist.*`,
  en + hi). Parity with the shared file is enforced by
  `__tests__/inventory-units.test.tsx` (web counterpart of Android's
  UnitCatalogParityTest): group/unit order, unique wires, frozen legacy values,
  and label-key resolution in both generated locale catalogs.

- **Item photos render from Google Drive; web photo upload is disabled**
  (2026-09-07, counterpart of Android ADR-063). The owner deleted the Supabase
  `inventory-images` Storage bucket — Storage serving and upload are dead. Item
  photos live in the owner's Drive with anyone-with-link sharing (the Android
  repair pass is enabling the existing 33), and `master_items.drive_image_id`
  is the **authoritative** cross-device photo reference (`image_path` was
  later dropped from the server schema entirely — see the 2026-09-08 entry).
  - **Rendering** (`src/lib/images/drive.ts` + the shared
    `ItemPhotoAvatar` used by the stock list, item detail and master list):
    thumbnails load from `https://drive.google.com/thumbnail?id={id}&sz=w320`.
    Endpoint verified against a real anyone-with-link file: it 303-redirects
    to `https://lh3.googleusercontent.com/d/{id}=w320` and serves image bytes
    with no cookies, so it renders in a plain `<img>`; a NOT-link-shared file
    redirects to a Google sign-in HTML page instead (the `<img>` errors). The
    lh3 URL is kept as a one-step `onError` fallback (same backend, but the
    direct host is known to rate-limit independently); a second error — or a
    row without `drive_image_id` — lands on the existing icon placeholder.
    This mirrors Android's own-token → public-link → placeholder ladder for
    the anonymous-web case. Full view initially opened
    `https://drive.google.com/file/d/{id}/view` in a new tab — superseded by
    the in-app lightbox (owner feedback, see the 2026-09-08 lightbox entry
    below); the Drive view page survives as the lightbox's full-res link and
    error fallback. The frozen `get_current_inventory` RPC does
    not return `drive_image_id`, so the stock query merges it from
    `master_items` client-side rather than touching the shared schema.
  - **Upload disabled**: Storage upload is gone and web has no Drive OAuth,
    so the master-item dialog's photo picker is removed and replaced by the
    current photo (from Drive) plus a localized hint
    (`inventory.master.photo_mobile_hint`, "Add photos from the mobile
    app") — honest UX instead of a broken picker. `createMasterItem` /
    `updateMasterItem` no longer take or touch photo columns (Android owns
    `drive_image_id`; a web edit must never clobber it). The
    photo section stays mounted as the insertion point for a future
    **server-side** upload flow (an API route holding Drive credentials).
    (`src/lib/images/compress.ts` was initially kept as that flow's client
    half, then deleted — see the 2026-09-08 entry.)

- **Image-architecture convergence: `image_path` off the schema, dead
  compress module deleted** (2026-09-08, counterpart of Android ADR-065;
  shared cc89bb2). The Android track dropped `master_items.image_path` from
  the server schema (it survives only as a device-local Room column) and
  reduced Storage to a logos-only baseline (`inventory-images` and
  `booking-invoices` buckets removed from `003_storage.sql`). Web never read
  or wrote `image_path` or those buckets, so this pass only removed the last
  dead artifact and refreshed comments:
  - **`src/lib/images/compress.ts` + `__tests__/image-compress.test.ts`
    deleted.** The module was unused by app code (its test was the sole
    caller) and was "kept as the client half of a future server-side upload
    flow" — but any such flow uploads through an API route that holds Drive
    credentials, and a server can (and should) own compression/cropping to
    enforce the ≤320px-square-WebP convention regardless of client; the
    Android app already defines that convention. Dead code with a live test
    suite costs maintenance for a hypothetical; git history keeps it if the
    flow ever lands.
  - **The one Storage exception stays: business logos.** Web is
    display-only — `fetchLogoPng` (`src/lib/invoice/client.ts`) downloads
    `logos/{businesses.logo_path}` (PNG only) to embed as the invoice PDF
    header; there is no logo upload UI on web (upload is Android-only). The
    guest local client stubs `storage.download` with an error so guest
    invoices render without a logo.

- **Item-photo tap opens an in-app lightbox, not a Drive tab** (2026-09-08,
  owner feedback: tapping an inventory image must render in the app, not
  bounce to drive.google.com). `ItemPhotoAvatar` (stock list, item detail,
  master list — all `expandable`) now opens `ItemPhotoLightbox`: a dark-
  backdrop dialog that loads the photo large via the **same public-endpoint
  ladder** as the thumbnail, just bigger —
  `drive.google.com/thumbnail?id={id}&sz=w1600` → lh3 `=w1600` on `<img>`
  error (`DRIVE_LIGHTBOX_WIDTH` in `src/lib/images/drive.ts`). Spinner while
  the large variant loads; both hosts failing (e.g. not link-shared yet)
  shows a localized message (`inventory.image.load_failed`) with a small
  "Open in Drive" link as the graceful fallback, and a subtle
  `inventory.image.open_in_drive` link stays under the image for
  full-res/download (Drive's viewer serves the original; web has no auth to
  proxy it). Close = button, backdrop click, or Esc. The dialog stops click
  propagation because the avatar sits inside row `ListItemButton`s that
  navigate. **Expense bill chips are intentionally unchanged**: the party
  ledger keeps opening `file/d/{id}/view` in a new tab (see the attachment-
  viewing entry above) — bills are *documents* authorized by the viewer's own
  Google session, not anyone-with-link images, so the public thumbnail
  endpoints the lightbox depends on would 403 there; owner feedback was
  scoped to inventory photos.

- **Expense-attachment picker removed — display + remove only on web**
  (2026-09-08, cleanup wave; the expenses counterpart of the item-photo
  decision above). The entry dialog's Camera/Gallery/PDF pills only ever
  inserted METADATA rows (`drive_file_id: null`) — web has no Drive upload
  path, so the picked bytes were silently discarded and the chips stayed
  "Upload pending" forever: a data-loss trap worse than honest absence. The
  picker (and the `insertAttachments` metadata insert in `_lib/queries.ts`)
  is deleted and replaced by the localized hint
  `expenses.entry.attachments_mobile_hint` ("Attach bills from the mobile
  app"). Existing attachments still render as chips — pending badge for rows
  the Android app has not uploaded yet — and can still be removed (a
  legitimate metadata tombstone). The future fix stays the reserved
  server-side Drive upload route (an API route holding Drive credentials),
  same as item photos.

- **Sign-out wipes the Dexie outbox** (2026-09-08, web mirror of Android
  ADR-040). Queued writes belong to the session that made them: leaving them
  behind lets a later account (or the same user in a different business) on
  the same browser replay them — RLS rejects cross-business rows, but only
  after producing confusing error entries in Sync status. Both sign-out
  triggers (app-bar icon and the menu identity row's confirmed sign-out) now
  run `clearOutbox()` (outbox + last-sync marker, `src/lib/outbox/outbox.ts`)
  before posting to `/auth/sign-out`. The identity row's confirm dialog
  already warns with the pending count — confirming now means "discard them",
  which the wipe makes true. **Guest-mode local data intentionally
  survives**: the guest contract keeps it on-device for re-entry, and the
  guest client never queues into the outbox anyway.

- **Manual invoice numbers in the booking form** (2026-09-08, parity with
  Android ADR-020 #4). Optional text field: unique per business
  (`invoiceNumberExists` in `src/lib/booking/repo.ts`, tombstoned bookings
  excluded; a duplicate blocks the save with
  `booking.form.invoice_number_duplicate`), frozen read-only once
  `bookings.invoice_number` is set — manually or by the first-invoice
  allocator, which keeps returning an existing number without consuming a
  counter value. Blank leaves `null` so the allocator assigns
  `{prefix}-{YYYY}-{counter}` on first invoice as before. The uniqueness
  check is best-effort like the overlap check (offline it cannot run; the
  invoice flow itself is online-only on web).

- **Booking-form field visibility prefs** (2026-09-08, parity with Android
  ADR-020 #5). Device-local booleans decide whether the booking form shows
  the security deposit (default OFF — Android's opt-in default now applies
  on web too), source chips and event times (both default ON). Stored in
  localStorage (`src/lib/booking/formFieldPrefs.ts`, key names mirror the
  Android DataStore keys), edited from Settings → "Booking form fields"
  (three switches). Hidden fields keep their loaded values on save — editing
  a booking with a deposit while the field is hidden never zeroes it.

- **Tentative bookings render 👤** (2026-09-08, parity with Android ADR-020
  #3). `displayIcon` (`src/lib/booking/displayIcon.ts`) returns 👤 for
  tentative bookings regardless of event type; the booking-title and
  calendar-pill helpers use it, covering agenda rows, day chooser, card and
  detail titles and month-grid pills. Presentation-only: the stored
  `event_icon` is untouched (confirming reverts automatically), and invoice
  PDFs/receipts and WhatsApp messages keep the stored icon — the same scope
  Android applies.

- **Cleanup wave 2026-09-08** (audit-driven; no contract changes).
  - `PlaceholderScreen` (WW-0 scaffold, zero references) and the unused
    `dexie-react-hooks` dependency deleted. `@emotion/cache` stays pinned in
    package.json: it is a direct peer dependency of `@mui/material-nextjs`'
    AppRouterCacheProvider, not an unused dep.
  - The About page reads its source-code URL from the shared catalog
    (`menu.about.source_code_url_web`, non-translatable data key — ADR-034
    pattern) instead of a hardcoded constant; Android's About keeps using
    `menu.about.source_code_url`.
  - "Delete permanently" on cancelled bookings is now an OUTLINED error
    button, matching the ADR-054 addendum spec (was `variant="text"`, a
    cosmetic drift from the Android M3 treatment).
  - Test-layout convention documented in AGENTS.md: component/integration
    suites live in the root `__tests__/`; pure-logic unit tests may colocate
    under `src/**/__tests__/`. Existing files already match — no moves.

- **Business logo on web is read-only** (2026-09-08, owner feedback: the web
  business profile had no image). The Settings → business profile card shows
  the logo fetched from the private `logos` bucket via the same
  `fetchLogoPng` helper the invoice header uses
  (`src/app/[locale]/(app)/menu/_components/BusinessLogoAvatar.tsx`), with a
  business-name-initials placeholder when absent. The web app deliberately
  has **no logo upload path** — capture/crop lives in the Android app and the
  bucket write policy is scoped to it — so the card pairs the preview with
  the localized `settings.business.logo_mobile_hint` ("change it from the
  mobile app", the `inventory.master.photo_mobile_hint` pattern). Guest mode:
  the local client has no storage, so guests always see the placeholder +
  hint.

- **List sorting parity** (2026-09-08, Android-parity feature). The Inventory
  stock list and the Expenses party list get a sort control (`SwapVert` icon
  + menu, `src/components/SortMenuButton.tsx`) with three orders — default
  **last updated** (newest first: a party's most recent entry `created_at`, a
  stock item's last transaction), Name A to Z, Name Z to A. Labels reuse the
  cross-platform `common.sort.*` keys (`open`/`last_updated`/`name_asc`/
  `name_desc`) added to the shared `designsystem` fragment by the Android
  track; the web `ListSortOrder` values are deliberately the key leaf names.
  Interpretations: the choice is a **device-local UI pref** persisted per
  list in localStorage (`samaroh_inventory_stock_sort`,
  `samaroh_expenses_party_sort` — same contract as the booking view toggle),
  never synced; zero-stock items stay grouped dimmed at the END with the
  chosen order applied *within* each group (so "last updated" never lets a
  recently-emptied item jump above in-stock rows); search filtering is
  orthogonal to the sort choice. Undated rows (no entries / never transacted)
  sort last under "last updated", ties fall back to A to Z (`src/lib/listSort.ts`).

- **Inventory transaction edit/delete = full FIFO replay** (2026-09-08,
  Android-parity feature). The item-detail transaction rows get a three-dots
  menu — Edit gated on `inventory.edit`, Delete on `inventory.delete` (§3
  hidden-not-disabled). Because every FIFO-derived column downstream of a
  mutated row becomes stale, an edit/delete **replays the item's whole live
  history chronologically** (`replayFifo` in `src/lib/inventory/fifo.ts`:
  `transaction_date` ascending, id as the deterministic tie-break) and
  rewrites every add lot's `remaining_quantity` plus every remove's derived
  cost-per-unit (`unit_price`), persisting only changed columns through the
  outbox-aware `updateWithOutbox` path — so offline queues and guest Dexie
  work unchanged, and a delete is the usual `deleted_at` tombstone (applied
  AFTER the sibling rewrites, so a mid-way failure leaves the delete
  unapplied rather than the history inconsistent). A mutation whose replay
  would make some historical remove exceed the stock available at its point
  in time is **rejected before anything persists**
  (`HistoricalNegativeStockError` → the localized
  `inventory.item.txn_history_negative`). Editable fields: quantity, unit
  price (adds only — removes derive theirs), notes; dates stay fixed.
  Interpretation: replay reads the item's current live rows at mutation time
  (last-write-wins with concurrent editors, same §8 posture as other web
  writes). Keys live in the web `web-expinv` fragment
  (`inventory.item.txn_*`) — the Android track had not published row-menu
  keys at implementation time; fold into cross-platform keys if/when it does.

- **Item-detail Add/Remove bottom bar** (2026-09-08, expenses-parity layout).
  The header Add/Remove buttons became a fixed bottom bar styled like the
  party ledger's gave/got bar, but in the **inventory palette** —
  Add = `primary` (the section's FAB color), Remove = `secondary` — NOT the
  expenses red/green, which encode money direction, not stock direction. The
  bar is gated on `inventory.create`, matching the stock-list FAB.

- **Responsive section FABs** (2026-09-08). The expenses add-party and
  inventory record-transaction FABs are icon-only (circular) below the
  shell's `md` boundary and extended (icon + text) at `md` and up
  (`src/components/ResponsiveGlassFab.tsx`), keeping the GlassFab glass
  styling and the aria-label in both modes.

- **Report amount autoshrink** (2026-09-08). Report-table number cells that
  would wrap instead shrink their font-size per cell to fit one line
  (`AutoShrinkText` in `menu/_components/`: scrollWidth-vs-clientWidth
  measurement re-run via ResizeObserver, floored at 9px), totals rows
  included. "Number cell" is detected by content — digits/₹/• and **no
  letters in any script** — so month labels, names, the TOTAL label and
  quantity-with-unit cells keep wrapping normally.

- **Marker rows never show a status chip** (2026-09-08, cross-platform parity
  rule). Marker-kind bookings must not show the 'Confirmed' status chip/text
  in the day chooser dialog, the month agenda and the events view rows —
  status is meaningless for a Lagan/Tilak day marker. The web's shared
  `BookingRow` already satisfied this (markers render no right-side chip at
  all since the no-payment-status change); this batch locks the rule in with
  surface-level regression tests (`__tests__/marker-row-status.test.tsx`)
  covering all three surfaces. Cancelled stays the one exception (chip +
  strikethrough). Scope note: the detail drawer's status chip is untouched —
  the rule targets row surfaces only, matching the Android item.

- **Notes feedback batch** (2026-09-10). Four interpretations:
  1. *Compact color picker.* `ColorSwatchPicker` gains a `compact` variant
     (22px dots, selected ring, one horizontally scrollable row) used by the
     note editor and the booking form; the event-type preset dialog keeps
     the standard wrapping grid. The vertical space freed in the note editor
     goes to the body field (minRows 3 → 6).
  2. *Tag type-ahead.* The note editor's tag field no longer lists all tags
     on focus: suggestions appear only while typing (200 ms debounce), with
     a "Create "{name}"" option whenever the typed name isn't an exact
     case-insensitive match; chosen tags are removable chips
     (`notes.picker.tags_create` / `tags_remove`, cross-platform keys).
  3. *Blank checklist items + empty notes (phantom "pills" bug).* Root cause
     of the owner-reported empty outlined pills on the mobile grid: blank
     checklist items in the jsonb render as empty rows, and the create flow
     inserts the row BEFORE the editor opens, so an abandoned create lingers
     as an empty outlined card. Fix: `sanitizeChecklist` drops blank items
     on the read path (`normalizeNote`) and the save path
     (`createNote`/`updateNote`); blank-NAMED tags are dropped on fetch; and
     closing/cancelling/saving a brand-new note with no content discards it
     (tombstone purge — Keep parity). Server-side cleanup of existing bad
     rows is owned by the Android track.
  4. *Tag management.* Manage-tags dialog behind an edit affordance next to
     the drawer's Tags header (gated on `notes.edit`, per the permission
     description "manage tags"): rename with case-insensitive duplicate
     validation; delete behind a confirmation stating the linked-note count.
     Delete = tombstone the tag AND its live links (`deleteTag`); notes stay
     unchanged; a grid scoped to the deleted tag falls back to the main list.
  Also fixed: the mobile notes drawer ignored the fixed app bar (zIndex
  drawer+1 paints over the drawer paper), hiding the top entries — the
  temporary drawer now opens with a `<Toolbar />` spacer, the same
  convention as the shell's permanent rail.

- **FILES section (shared migration 009) + nav overflow rule** (2026-09-29).
  Implements the cross-platform contract in the shared repo's
  `docs/files-tab-design.md` (D1–D22) — the Android track builds from the
  same document in parallel; nothing in the shared contract was changed here
  (one additive key, `files.action.more`, the kebab a11y label). Web
  interpretations:
  1. *Route.* `/files/[[...folder]]` (optional catch-all): `/files` = top
     level, `/files/{folderId}` = inside a folder. One mounted screen for
     every folder (only the param changes), so the index is fetched once and
     folder navigation is instant; breadcrumbs / Up / folder rows push the
     route. A folder id the index does not contain (tombstoned, or RLS
     withheld a restricted subtree) shows `files.access.no_access` over the
     top-level listing.
  2. *Index authoritative, client prunes.* `fetchFilesIndex` loads the LIVE
     `folders` + `files` rows of the business; `pruneIndex` hides every
     subtree whose ancestor chain is broken (no server cascade — D2/D10) and
     the files under it. Clients never re-derive restricted-folder access
     (RLS already filtered); only the owner's access editor reads
     `folder_access`.
  3. *Nav overflow (D15).* `NAV_MODULES` = booking, expenses, inventory,
     notes, files; the mobile bottom bar shows the first
     `BOTTOM_BAR_MODULE_CAP` (4) visible modules + Menu, the rest overflow
     into a "More" section at the TOP of the Menu tab
     (`files.nav.more_section`, icon rows) and into menu search (entries
     gated exactly like the rows). An overflowed module's route highlights
     Menu in the bar. The desktop rail is uncapped. Section definitions moved
     to `src/components/navSections.tsx` (shared by AppShell, MenuHome,
     menu search).
  4. *Writes.* All three tables go through `insertWithOutbox` /
     `updateWithOutbox` (`OutboxModule` gains `files`); `folder_access` uses
     the composite `match` locator with `entityId = "folderId|memberId"` and
     is a soft link (revoke = tombstone, re-grant clears it on the same PK
     row — never a DELETE op). Folder delete = client-side recursive
     tombstone (files, then folders children-first, then the folder) +
     best-effort Drive deletes of the copies this tab's linked account owns.
     An unrestricted folder keeps its (inert) allow-list rows so flipping it
     back restores the previous members.
  5. *Search (D11).* Global, client-side over the fetched index
     (case-insensitive substring, folders A–Z then files newest first) with
     `files.search.result_path` = `All files › Folder › Sub` built from
     catalog strings; empty query = current folder.
  6. *Guest mode.* Dexie v4 adds `folders` / `files` / `folder_access`
     stores, so folders, listing, search and the index work on-device; the
     Upload action is replaced by `files.upload.guest_hint` (no Google
     account to upload with) and drag-and-drop is disabled.
  7. *Permissions.* `files.manage_folders` normalises as
     `coalesce(manage_folders, upload, false)` (generalised inheritance table
     shared with the notes split keys); presets Viewer = view, Staff = view +
     upload (+ manage_folders materialised), Manager = all four. Every
     action is permission-HIDDEN (ADR-038): Upload / New folder / Rename /
     Delete / Manage access (owner only); a folder without any applicable
     action has no kebab at all. Pre-009 permission blobs no longer match a
     preset chip until the owner re-saves (same launch posture notes had).
  8. *Backup parity.* Not applicable on web — Drive backup/restore is an
     Android-only feature (see "Web Settings scope"); the metadata rows sync
     through Supabase like every other table.

- **Browser-side Google Drive linking (GIS `drive.file`) for Files uploads**
  (2026-09-29, design D8/D9). The web app gains its first Drive write path:
  `src/lib/google/drive.ts` loads the Google Identity Services script on
  demand and requests a `drive.file` access token with the SAME
  Web-application OAuth client id Android uses,
  `NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID` (the owner registers the site origins as
  Authorized JavaScript origins). Tokens live in memory + sessionStorage
  (tab-scoped, refreshed a minute early; a 401 drops the cache); the popup is
  only ever opened from the Connect button of the `files.upload.link_google_*`
  prompt (user gesture → no popup blockers), and `interactive: false` calls
  never open one. Uploads: multipart Drive v3 (XHR for progress, 3 in
  flight), original bytes (no recompression), into
  `Samaroh/{Business}/files/{Folder}/{Sub}` (find-or-create per segment,
  memoised per session, `/` → `-`), then an anyone-with-link reader
  permission (best-effort, ADR-059 posture), THEN the `files` row — a server
  row is always openable (D19). The user's `google_accounts` row is upserted
  with the `Samaroh/` root folder id so Android and web share one root.
  Uploads are online-only (bytes are never queued); the size (25 MiB) and
  batch (20) gates run before any network call. Every network call has a hard
  timeout (anti-stall: script 15 s, consent 120 s, metadata 30 s, upload
  180 s). The app builds and runs without the env var: picking a file then
  shows `files.upload.not_configured`. The Menu → Settings Google row is
  untouched (still the "not configured" stub) — linking is contextual to the
  first upload, matching the Android "Connect Google Drive" prompt.

- **Web chrome feedback batch: no title-bar sign-out, Files in the bottom
  bar, Menu behind a kebab, destination-folder picker** (2026-09-29, owner
  feedback on the Files tab). Four interpretations:
  1. *Sign-out leaves the title bar.* The persistent logout icon (and its
     hidden POST form) is gone from `AppShell`; the Menu identity row is the
     ONLY sign-out affordance (confirm dialog + outbox wipe unchanged, ADR-040
     parity) and it renders on every breakpoint because the Menu page is one
     page. Guest mode / no session had no counterpart (the header icon was
     the guest's only way out), so the identity row's not-signed-in state now
     carries a **Sign in** action (`menu.identity.sign_in`, web-menu
     fragment) that opens the sign-in page — signing in ends guest mode
     (`SignInForm` → `leaveGuestMode`), and the same route clears the guest
     cookie server-side on a real sign-out later. Menu search gains the
     matching `sign_in` entry (visible exactly when `sign_out` is not).
  2. *Bottom bar = modules only; Files takes Menu's slot.* `BOTTOM_BAR_MODULE_CAP`
     4 → 5 (Material 3's 5-item limit now holds modules alone); the bar shows
     the visible modules in nav order — Booking, Expenses, Inventory, Notes,
     Files — with Files hidden (not greyed) without `files.view`, so the bar
     simply has one fewer tab (a member with no viewable module gets no bar at
     all). The D15 overflow split + Menu → More section + menu-search rows
     stay wired but are inert with five modules (a sixth would overflow —
     documented in `visibility.ts`). Desktop: the rail already listed Files
     in the same position; Menu stays its LAST rail entry because the rail
     does not list the Menu page's children (Settings / Reports / Members /
     About) — it is the desktop's discoverable route to them and there is no
     crowding to relieve. Nothing in the shared contract changed; the
     Android track applies the same feedback in parallel.
  3. *Menu = title-bar kebab on mobile.* A `MoreVert` icon button to the
     RIGHT of the sync indicator (last toolbar control; `aria-label` =
     `common.nav.menu`, `aria-current="page"` + primary tint on `/menu`)
     links to the EXISTING `/menu` route — matching Android's kebab → Menu
     screen — so the search field, identity row, More section and every
     permission-gated row survive untouched. Shown on `xs`–`sm` only; on `md+`
     the rail's Menu entry is the affordance (no duplicate control). Guest
     mode: same kebab, guest-appropriate items (Sign in, no Members).
  4. *Destination-folder picker with New folder (D18 parity).* Web has no
     share sheet and the upload dialog is the native file picker, so the
     picker applies to the Files screen upload flow when uploading from a
     NON-folder context — the global search results view (picker or drop):
     `FolderPickerDialog` (title reuses `files.share_target.pick_folder_title`,
     confirm `files.picker.confirm`, hint `files.picker.selected_hint`; new
     `web-files` fragment) lists the whole reachable tree indented (root
     row + folders A–Z per level, `flattenFolderTree`) with the current route
     folder preselected (top level at `/files`). **New folder** is
     permission-HIDDEN (`files.manage_folders`, plus the client depth cap),
     reuses `FolderNameDialog` (same duplicate validation against the LIVE
     siblings of the selected folder), creates the folder through the outbox
     path and SELECTS it, so the very next confirm uploads there. Confirm then
     runs the normal chain (Connect-Google prompt when unlinked → upload).
     Uploads from a folder view stay direct (no picker); there is no move
     action on web (nothing else to apply the picker to).

- **Files feedback batch 2 — rename files, move files/folders, lazy folder
  picker, phone-sized dialogs** (2026-09-30, owner feedback on the Android
  Files tab; web parity, both tracks in parallel against the same shared
  keys). Six items, one contract change:
  1. *Shared migration 010 (`010_files_rename_move.sql`, shared a5ee3b9 —
     authored on the Android track; the web track validated it independently)
     — REQUIRED on the live DB before Move works.* 009 pinned
     `folders.parent_id` and `files.folder_id` as immutable in the guard
     triggers (design D14 "move out of scope v1"). 010 replaces the two guard
     bodies and keeps every other 009 rule: a folder move needs
     owner/`files.manage_folders` and an accessible destination
     (`can_access_folder`, checked in the trigger because a WITH CHECK
     subquery cannot see the new parent chain) and is cycle-guarded for
     everyone (destination = self or a live descendant → exception); a file
     move rides the unchanged `files_update` policy (owner / `files.delete` /
     uploader with `files.upload`) whose WITH CHECK covers the destination
     folder. The **depth cap is client-only** (D13: 10 levels; the RLS walk
     cap is 64) — both clients validate `depth(destination) + height(moved
     subtree) ≤ 10` before writing; a nonexistent destination fails the FK; a
     name clash fails the 009 partial unique index (23505) — clients pre-check
     both. File `name` was already mutable for whoever passes RLS (the 009
     upsert-retry allowance); 010 only documents it as the Rename-file
     contract. Web re-validated the adopted file on scratch Postgres 15
     (001→010 replay + probes as owner / staff / manager / viewer: viewer
     move → no row, staff move OK via inherited manage_folders, cycle
     rejected, restricted destination rejected for a non-member and accepted
     for the owner, FK on a nonexistent destination, 23505 on a name clash,
     staff renaming someone else's file → row invisible, tombstone without
     `files.delete` rejected, idempotent re-apply). Owner handoff:
     `~/.luminous/handoff/shared-010-files-move-owner-ddl.md`. Until the owner
     applies it, Move fails server-side and the UI shows
     `expenses.error.save_failed` — nothing is lost; PostgREST answers 4xx so
     the op is rejected, not queued forever.
  2. *Rename (files + folders) — kebab → prefilled name dialog.* Folder rename
     already existed (`FolderNameDialog`, D12 rules + live-sibling
     uniqueness). File rename: new `FileNameDialog`, `validateFileName`
     (required / no `/` / ≤ 255 — **no** duplicate rule, file names may repeat,
     D12), `renameFile` through `updateWithOutbox`. **Gating** (recorded here
     for both tracks): folders → `files.manage_folders`; files → `files.upload`
     **for the member's own uploads**, any file for the owner or a
     `files.delete` holder — `canModifyFile` mirrors the `files_update` RLS
     policy exactly so the client never offers a write the server rejects
     (a plain "files.upload" gate would 0-row-update someone else's file for
     a Staff member). Hidden, never greyed (ADR-038).
  3. *Drive mirror is best-effort and token-gated* (`_lib/driveMirror.ts`):
     only when the client id is configured AND this browser already holds a
     Drive token (`interactive: false` — never a popup from a rename); the
     metadata row is written FIRST and is authoritative. File rename → PATCH
     `name`; folder rename → find the mirror folder by its OLD path
     (find-only, no create) → PATCH; file move → find-or-create the
     destination path → PATCH `addParents/removeParents` after reading the
     current parents; folder move → find old path + ensure destination path →
     re-parent. Every failure (403 not my copy, 404, timeout) is swallowed;
     the path-keyed folder memo is cleared after a rename/move. Other
     members' copies are untouched (their Drives, D4).
  4. *Move (files + folders) — kebab "Move to…" (`files.action.move`, one key
     for both kinds) → `FolderPickerDialog mode="move"`.* Current location
     preselected (its ancestors pre-expanded), the moved folder's own subtree
     HIDDEN from the list (it can never be its own destination), confirm runs
     `validateFolderMove` / `validateFileMove` (`same_folder` / `into_self` /
     `too_deep` / `duplicate_folder` → inline `files.move.*` error, nothing
     written), then ONE `parent_id` / `folder_id` UPDATE through the outbox —
     the subtree follows by reference, no per-child ops. Snackbar
     `files.move.done` names the destination folder (root label at the top
     level). Gating: files as in (2), folders `files.manage_folders`.
  5. *Lazy folder picker (both modes).* `lazyFolderTreeRows`: top-level row +
     ROOT folders only until a row is expanded; a row with children carries a
     chevron (`files.picker.expand/collapse` a11y labels, `role=tree` /
     `treeitem` + `aria-level` / `aria-expanded`); children indent one level
     per depth; the root row is selectable. New folder still creates under the
     selection, expands the parent and selects the child.
  6. *Dialog sizing on phones.* `compactDialogProps` (`_lib/dialogSx.ts`):
     paper margin 8 px (MUI default 32 px left a 296 px dialog on a 360 px
     viewport), `calc(100% - 16px)` width on `xs`, the usual `xs` max-width
     from `sm` up; body-size (`body2`) row text, 40 px rows, 36/32 px icon
     gutters. Applied to the picker, both name dialogs and the access editor
     (item 4 of the feedback: the only other "chooser" dialogs on web; the
     text-only confirms keep MUI defaults). Opening files (item 5) is
     unchanged and already consistent with expenses/inventory: images → the
     in-app lightbox (public thumbnail ladder), anything else →
     `drive.google.com/file/d/{id}/view` in a new tab — the same URL the
     ledger's bill chips use, anyone-with-link, so no account prompt beyond
     what a bill attachment shows.
  7. *Strings* (shared `files` fragment, en + hi, ADD only). Adopted from the
     Android track's a5ee3b9: `files.action.rename_file`, `files.action.move`,
     `files.file.name_label|name_required|name_invalid|renamed`,
     `files.move.title|confirm|done|same_folder|into_self|too_deep`,
     `files.picker.expand|collapse` (`files.file.no_viewer_app` is
     Android-only). Added by web in d6e94e8: `files.move.selected_hint`
     (helper line under the list) and `files.move.duplicate_folder` (the
     23505 pre-check). The web track's first draft of the same batch (own
     010 with a server-side depth cap + `move_file`/`move_folder`/`same_place`
     keys) was discarded unpushed in favour of the contract that landed
     first — one contract, no renames.
  8. *Tests.* `files-rename-move-logic` (file-name rules, lazy rows incl.
     exclusion, move validation incl. the 9+3 / 7+3 depth boundary, RLS
     gating), `files-rename-move` (screen: hidden-not-greyed kebab entries per
     role, prefilled rename + validation + mirror call, move file/folder end
     to end on the local store incl. same-place / duplicate / depth errors,
     Hindi), `files-drive-client` (rename / move / find-only path),
     `files-folder-picker` updated for the lazy tree; Playwright
     `files-rename-move.spec.ts` at a 360 px phone viewport (root-only
     picker, paper ≥ 340 px wide, expand → move → listing updates;
     screenshots in `test-results/files-rename-move/`). Pre-existing, unrelated:
     `e2e/files.spec.ts` rail test fails hermetically since fa8c07a (`/menu`
     now redirects to sign-in without a session) — not touched here.
  9. *Reconcile with Android (2026-09-30, cross-track parity).* The move
     picker's validation is now LIVE, matching Android: `validateTarget` runs
     on the CURRENT selection, the `files.move.*` error shows at once and the
     Move button is `disabled` until a valid destination is picked (previously
     it ran on confirm). Android in turn adopted this picker's hidden moved
     subtree, `files.move.duplicate_folder` and the `files.move.selected_hint`
     helper. Gating, name rules, depth/cycle guards were already identical
     (shared `files-tab-design.md` §6 records the reconciled UX). Tests in
     `files-rename-move` assert the disabled button + live error per case.

- **Expenses summary period switch — This month (default) / This year / All
  time** (2026-10-01, owner feedback; web + Android in parallel against the
  same shared keys, shared 5ee7711). Interpretations:
  1. *Scope.* Only the "You gave / You got" card at the top of the Expenses
     home is period-scoped. Per-party net balances in the list and the party
     ledger stay ALL-TIME — a balance is a running total, cutting it by month
     would show a number nobody owes.
  2. *Membership is by `expense_date`, local calendar.* `isInSummaryPeriod`
     (`src/lib/expenses/summaryPeriod.ts`) compares the ISO `yyyy-mm-dd`
     PREFIX with the device's local `yyyy` / `yyyy-mm` built from `Date`
     getters — never `toISOString()`, never `new Date(expenseDate)` — so an
     entry dated today is never pushed into last month/year for a user east
     of UTC in the evening (IST 23:30 is tomorrow in UTC), and a
     `yyyy-mm-01` row is never parsed as the previous local day west of UTC.
     Boundaries inclusive on both ends; `created_at` is irrelevant.
  3. *Default THIS MONTH; persisted per device.* `localStorage`
     `samaroh_expenses_summary_period` ∈ `month|year|all`, same contract as
     the list-sort / booking view-toggle prefs (unknown or unavailable
     storage → default; nothing written until the user chooses). MUI
     `ToggleButtonGroup` (exclusive, `fullWidth`, ≤ 420 px) inside the card,
     `aria-label` `expenses.summary.period_label`; re-tapping the active
     segment is ignored so exactly one period is always selected.
  4. *Masking unchanged.* `view_amounts=false` renders `MaskedAmount` in every
     period; the switch still works (it is a layout preference, not data).
  5. *Single line.* Each amount renders through the reports'
     `AutoShrinkText` (imported from `menu/_components`, not moved — shared
     components change via the integrator) so long ₹ totals shrink instead of
     wrapping in a 160 px half-card; labels are `noWrap`. The MUI `h6` box
     carries `data-testid="summary-gave|summary-got"` for tests.
  6. *Strings* (shared `expenses` fragment, en + hi, ADD only):
     `expenses.summary.period_label|period_month|period_year|period_all`.
     Pulled `origin/main` first — no Android keys existed yet, so the web
     track authored them; Android adopts the same ids.
  7. *Tests.* `expenses-summary-period-logic` (month/year/all boundaries,
     local-midnight safety both directions, zero-padding, no-parse guarantee,
     persistence incl. blocked storage), `expenses-summary-period` (screen:
     default + three states + totals by `expense_date`, persistence and
     restore, unknown value fallback, party balances untouched, masked member,
     autoshrink wrapper, Hindi labels); Playwright
     `expenses-summary-period.spec.ts` at a 360 px phone viewport in guest
     mode (default pressed state, no segment wrap, one-line amounts, reload
     restores the choice; screenshots in `test-results/expenses-summary-period/`).

- **Metadata lines are small + MONOSPACE + muted (`MetadataText`)**
  (2026-10-02, owner feedback on the booking card: the notes and the
  "Added by … on …" audit line read alike; web + Android in parallel).
  Interpretations:
  1. *Convention.* Attribution / timestamp / audit text is METADATA and renders
     through `src/components/MetadataText` — the new theme typography variant
     `metadata` (`src/theme/theme.ts`: caption size 0.75rem, monospace stack
     `"Roboto Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono",
     monospace`, 0.02em tracking) in `text.secondary`. Android's equivalent is
     `labelSmall` + `FontFamily.Monospace` + `onSurfaceVariant`. Content
     (notes, names, amounts, sizes) stays body size in `text.primary` — the
     booking card's notes moved from `body2 text.secondary` to `body2
     text.primary` (`pre-wrap`) for exactly that contrast.
  2. *Applied to* booking detail (`booking.card.audit_added`), expenses home
     (party row "last entry" relative time) and party ledger (entry date above
     the notes), Files list + grid (`files.file.added_by`, split from the size
     label which is content), inventory stock list (`inventory.stock.updated`
     suffix, split from the quantity) and the item transaction history's
     date/time cell. Notes has no attribution/timestamp line on web today and
     no shared key for one, so nothing was added there (zero hardcoded
     strings); the checklist "+N more" hint stays a plain caption (count, not
     metadata). Payment-history rows are records, not metadata — unchanged.
  3. *Default element.* `span`, so a `MetadataText` can sit inside a
     `ListItemText` secondary (`<p>`) next to content text; pass
     `component="div"` for a standalone line. Carries `data-metadata` for tests.
  4. *Tests.* `metadata-text` (variant class, monospace family, 0.75rem,
     `--mui-palette-text-secondary`, distinct from adjacent body text, span
     default); `inventory-zero-stock` updated for the split secondary;
     Playwright `booking-detail-metadata.spec.ts` at a 360 px phone viewport
     (audit line monospace and smaller than the notes; screenshot in
     `test-results/booking-detail-metadata/`).

- **Marker event types are badged in every CHOICE surface (`MarkerBadge`)**
  (2026-10-07, owner feedback: in the Add/Edit booking form's event-type
  picker a Lagan/Tilak-style marker type looked exactly like a bookable type;
  web + Android in parallel). Interpretations:
  1. *Shared component.* `src/components/MarkerBadge` — a small outlined MUI
     `Chip` with an `OutlinedFlag` icon and the new shared key
     `booking.event_type.marker_badge` ("Marker" / "सूचक"), carrying
     `data-marker-badge` for tests. It renders next to every event type whose
     `kind === 'marker'` wherever types are listed for choice: the booking
     form's picker options and the event-types manage list (which previously
     used a text-only chip with `booking.marker.badge`; the manage list keeps
     its own-line layout and the default-colour dot). The chip is deliberately
     part of the option's accessible name ("⭐ Lagan Marker") — never
     `aria-hidden`.
  2. *Picker.* `TextField select` options render "icon label" + badge for
     markers; `renderValue` renders the CLOSED field as "icon label" for
     bookable types and badge + "icon label" for a selected marker (the same
     badge Android shows as the field prefix — reconciled for parity at
     release v0.20.2) and the field's `helperText` shows
     `booking.event_type.marker_hint` ("Marks a date only - no amounts or
     availability conflicts") while a marker is selected — add and edit mode
     alike, cleared on switching to a bookable or the free-text custom type.
     The picker had no colour dot before and still has none (the manage list
     keeps its dot).
  3. *Keys.* Both keys were agreed with the Android track and live in the
     shared `booking` fragment (ADD only; `booking.marker.badge` — the
     calendar/list entry badge — is untouched). Hindi: the picker/manage badge
     says "सूचक" while the calendar-entry badge (`booking.marker.badge`) still
     says "निशान"; harmonising the two is a follow-up for the shared repo.
  4. *Tests.* Jest `booking-form-marker-badge` (badge on marker options only,
     incl. the flag svg, none on bookable/custom; hint only while a marker is
     selected, incl. edit mode; Hindi copy differs from English);
     `booking-form-marker` option lookup became prefix-based because marker
     options now carry the badge in their name; `event-types-row-layout` and
     the 320 px Playwright spec read `booking.event_type.marker_badge`.
     Playwright `booking-form-marker-badge.spec.ts` at a 360 px phone viewport
     in guest mode (seeded Lagan + Tilak badged, no others; hint + hidden
     amounts on selection; Hindi; screenshots in
     `test-results/booking-form-marker-badge/`).

- **Invoice: notes block, no business-type line, logo top-left, display
  invoice number + file name** (2026-10-12, owner feedback; shared
  `docs/invoice-layout.md` + `invoice/layout-spec.md` @ a2ab612; web + Android
  in parallel). Interpretations:
  1. *Notes source.* The new Notes block (§3a, after the Event block) prints
     `bookings.notes` verbatim — trimmed, author line breaks kept, word-wrapped
     to the 515 pt content width (`wrapText`, exported from
     `src/lib/invoice/pdf.ts`), 11 pt body, emoji stripped per run, never
     truncated. `InvoiceData.notes` is the booking's OWN notes; the "Imported
     — …" text the owner saw was `booking_payments.notes` in the payment
     table's Notes column, which keeps printing genuine payment notes — the
     owner clears the import markers once with the shared
     `scripts/clear-import-payment-notes.sql`. Text receipt: `Notes: …` line
     right after the event line, same non-blank rule.
  2. *Page overflow.* The renderer was single-page with a fixed Y cursor. A
     long note may now push later sections down, so every section start, each
     payment row, the total row and the balance band pass an `ensureSpace`
     guard that continues on a fresh A4 page (Y restarts at the top margin;
     the footer is drawn on the last page). One-page invoices are unchanged.
  3. *Header.* `InvoiceData.businessType` is REMOVED (not just unrendered) so
     no renderer can print it by accident; `businesses.business_type` is
     untouched in the schema/profile. Address/owner lines are skipped when
     blank. The logo (56×56, flush with left+top margins, text 12 pt to its
     right; no logo → text at the margin) was already drawn so; tests pin the
     geometry. **Correction (2026-10-13 reconcile):** the 8 pt corner radius
     the spec requires was NOT applied on web (Android clips with a rounded
     path; web drew the square PNG). `renderInvoicePdf` now wraps `drawImage`
     in `q … Q` with a rounded-rect clip (`roundedRectClip`, cubic-Bézier
     corners, `W n`) so both PDFs show the identical tile; tests assert the
     clip operators and their order around the image.
  4. *Display number.* ONE pure helper `displayInvoiceNumber(stored, prefix)`
     (`src/lib/invoice/number.ts`): `^[0-9]+$` → `{prefix}-{n:04d}`
     (`88` → `INV-0088`, `0088` → `INV-0088`, `12345` → `INV-12345`), else
     verbatim. Applied in `buildInvoiceData` (so PDF header and text receipt
     share it) and in the detail drawer's "Invoice no." line. The stored
     value never changes (uniqueness check + paper-register mapping stay on
     the raw string). Web has no Google Calendar description line — nothing
     to update there.
  5. *File name.* `invoiceFileName(stored, prefix)` = display form + `.pdf`,
     chars outside `[A-Za-z0-9._-]` → `-`; `BookingScreen` passes it to
     `downloadPdf` (previously `${invoice_number}.pdf` → `88.pdf`).
  6. *Tests.* `invoice-number` (the shared six-row display table + file-name
     sanitising), `invoice-pdf` (no business-type run, blank header lines
     skipped, Notes block absent/present/verbatim/newlines/emoji-stripped,
     long note wraps without truncation, 2-page overflow via
     `PDFDocument.load`, `wrapText` unit cases, logo geometry with/without
     logo), `invoice-receipt` (notes line placement, no business type),
     `booking-detail-invoice-number` (display form on the card line, stored
     untouched); Playwright `invoice-download.spec.ts` at a 360 px phone
     viewport in guest mode (manual `88` → detail shows `INV-0088`, download
     `suggestedFilename` = `INV-0088.pdf`; screenshot in
     `test-results/invoice-download/`).

- **Record expense against an event (`expenses.booking_id`, shared migration
  012)** (2026-10-12, owner feedback; shared `docs/expense-against-event.md`
  @ a2ab612; web + Android in parallel). Interpretations:
  1. *Entry point.* `BookingDetail` gets an outlined "Record expense" button
     (`booking.card.action_record_expense`, ReceiptLong icon) right after
     Record payment. Gate = `expenses.create` (there is no `expenses.add` in
     the permission schema) — `fetchBusinessContext` now also derives
     `expensePermissions {create, manage_parties}` from the member's blob
     (owners: all true). HIDDEN, never greyed; never on cancelled or
     marker-kind bookings; tentative bookings keep it.
  2. *Dialog.* The EXISTING `EntryDialog` grows an optional `bookingPrefill`
     prop (`partyId` becomes nullable — null only in that mode): title =
     the action label, the customer's name shown, a You gave / You got
     `ToggleButtonGroup` (direction defaults to `paid` and stays editable —
     the plain ledger dialog has no toggle because it is opened per
     direction), amount empty, date = device-local today, notes =
     `expenses.entry.booking_notes_default` with the localized type label
     (`eventTypeLabel`, no emoji) and the card's `formatDateRange` text. The
     dialog runs on `useBusiness()` as before, so it works unchanged inside
     the Booking screen (same guarded client / guest local client).
  3. *Party at SAVE time only.* `resolveBookingParty` (expenses `_lib/queries`)
     loads the business's LIVE parties and matches `lower(trim(name))`
     client-side (`matchLiveParty`, earliest `created_at` among twins — the
     guest local client has no `ilike`, and the party list is small); else
     creates `{name trimmed, phone or null, business_related=false}` via
     `createParty`. Without `expenses.manage_parties` and no live party it
     throws `PartyCreateForbiddenError` BEFORE any insert; the dialog shows
     `expenses.entry.party_create_forbidden` ({name}) as a `role="alert"`.
     Phone is never back-filled. Nothing is written on open.
  4. *Write path.* `ExpenseInput.bookingId` (optional) → `createExpense`
     puts `booking_id` on EVERY insert (null for plain entries) through the
     normal `insertWithOutbox`; `updateExpense` never touches the link.
     `ExpenseRecord.booking_id` is read via one `EXPENSE_COLUMNS` list used
     by both explicit selects and coalesced to null (`normalizeExpense`) for
     pre-012 servers / older guest rows. Guest mode: the Dexie store is
     schemaless, so the column needs no local migration. The server column
     MUST exist before this build ships (PGRST204 otherwise) — owner handoff
     `~/.luminous/handoff/shared-012-owner-ddl.md`.
  5. *Chip.* Party ledger rows with `booking_id` render a small outlined
     primary MUI `Chip` (Event icon, `data-event-chip`) =
     `expenses.ledger.event_chip` with `{firstName · EventType}`
     (`eventChipLabel`; first name per the `pillLabel` convention) — content,
     NOT `MetadataText`. Bookings are resolved by `fetchLinkedBookings`
     (`.in('id', …)`, live only, never throws). Tap (stopPropagation — the
     row is the edit affordance) → `router.push('/booking?open=<id>')`,
     gated by `booking.view` (without it: `clickable=false`, no handler).
     Unresolvable booking → `chipLabelFromNotes` (first ` · ` segment of
     the notes) else no chip; a raw id is never rendered. The Expenses home
     lists parties, not entries, so it has no chip.
  6. *Deep link.* `BookingScreen` reads `?open=<bookingId>` once from
     `window.location` (same client-only pattern as `useHighlightParam` —
     no `useSearchParams` CSR bailout), fetches it (`fetchBookingById`),
     switches to the month view at the booking's start month and opens the
     detail drawer. Unresolvable → plain calendar.
  7. *Out of scope (per contract).* Booking card does not list its
     expenses; reports unchanged; no saved-snackbar (no shared key — the
     dialog closing is the confirmation, as for ledger entries today).
  8. *Tests.* `expense-against-event-logic` (match/twins/tombstone/no
     back-fill, create flags, forbidden writes nothing, `booking_id` on
     every insert + read back, `fetchLinkedBookings`), 
     `record-expense-against-event` (button matrix: perm/cancelled/marker/
     tentative; dialog pre-fill, editable toggle, save creates party + ONE
     linked row, nothing on open, forbidden alert, existing-party save
     without manage_parties), `party-ledger-event-chip` (label, push to
     `/booking?open=`, inert without booking.view, notes fallback, omitted,
     no raw id); Playwright `record-expense-against-event.spec.ts` at a
     360 px phone viewport in guest mode (card → prefilled dialog → save →
     ledger chip → back to the booking detail; four screenshots).

- **Calendar day colour — one shared rule, no blending** (2026-10-12,
  owner feedback "two red bookings showed purple"; shared
  `docs/calendar-day-color.md` @ a2ab612; web + Android in parallel).
  Interpretations:
  1. *Web was not affected.* The month grid paints one pill per booking
     (`CalendarGrid` lane layer) and has no per-day fill, so two red
     bookings already render as two tomato pills; the "purple" was
     Android's `singleOrNull()` fallback to `tertiaryContainer`. Pills stay
     per-booking (contract).
  2. *The rule now exists on web too* — `dayFillColor(covering, presets)`
     in `src/lib/booking/bookingColors.ts` + `paletteIndex(key)`: tentative
     never fills; all firm colours equal → that colour (all null → themed
     default, returned as `undefined`); mixed → lowest `booking-colors.json`
     index (order is contractual: tomato … graphite; unknown keys rank after
     the palette, null last); status does not rank; `null` return = no
     fill. Callers pass `bookingsOnDate(iso, visibleCalendarBookings(…))` so
     cancelled rows and ADR-041-losing markers are already excluded. Any
     future aggregated per-day indicator (compact month, dots) MUST use it.
  3. *Tests.* `src/lib/booking/__tests__/dayFillColor.test.ts` carries the
     contract table verbatim (one red, two red, red+sage, sage+graphite,
     sage+null, null+null, red+tentative, tentative only, marker red + real
     sage) plus no-blend/on-colour, status-agnostic, empty and cancelled
     cases; Playwright `calendar-day-color.spec.ts` at a 360 px phone
     viewport in guest mode (two tomato bookings on today → both grid pills
     computed `#C62828`; pills carry `data-booking-pill={paint.kind}` for
     the locator; screenshot in `test-results/calendar-day-color/`).

- **Booking tab summary — one line, autoshrink, never wrap** (2026-10-12,
  owner feedback: crore-scale totals wrapped the "Received / Pending" row on
  phones; Android parity via `AutoShrinkText`). Interpretations:
  1. `SummaryCard` renders each figure through the reports' `AutoShrinkText`
     (imported from `menu/_components`, not moved — shared components change
     via the integrator) inside a `subtitle1` half that owns `flex: 1 1 0;
     min-width: 0` of a single flex row (`data-testid` `booking-summary-row`,
     `summary-received`, `summary-pending`). The span is `nowrap` +
     `overflow: hidden` and shrinks its font to fit (floor 9 px); it never
     wraps and never ellipsises before the floor.
  2. Masking (`booking.view_amounts=false` → `₹•••`) and the success/error
     colours are unchanged; the string keys are the existing
     `booking.summary.*`.
  3. *Tests.* `booking-summary-autoshrink` (flex halves, single-line span
     styles, colours, masking); Playwright `booking-summary-one-line.spec.ts`
     at a 320 px phone viewport in guest mode (₹9,99,99,999 pending: one
     line, no horizontal overflow, font ≥ 9 px; screenshot in
     `test-results/booking-summary-one-line/`).

- **Reports quick filter — −12m · −3m · This month · +3m · +12m · Custom**
  (2026-10-12, owner feedback; shared `docs/reports-range-filter.md` @
  a2ab612; web + Android in parallel). Interpretations:
  1. *One component already.* Every report page is `ReportScreen`, which
     renders the single `DateRangeFilter` — nothing to consolidate; the
     component was rewritten on the contract and its range math moved to a
     pure module `src/lib/reports/range.ts` (`RANGE_PRESETS` in contract
     order, `presetRange(preset, todayIso)`, `addMonthsClamped`,
     `monthBounds`, `localTodayIso`, `DEFAULT_RANGE_PRESET = 'minus_12m'`).
  2. *Math.* `minus_N` = `today − N months … today`; `plus_N` = `today …
     today + N months`; `this_month` = whole calendar month; inclusive ends.
     "Today" is the DEVICE-LOCAL date from `Date` getters (ADR-091 rule — the
     old helper used `toISOString()` + UTC months, so an IST evening computed
     tomorrow's range). Month arithmetic is integer math on the ISO parts
     clamped to the target month's last day (Jan 31 → Feb 28/29), never
     `Date` month overflow. The default stays the trailing 12 months, ending
     today — identical to Android (which moved its end from end-of-month to
     today).
  3. *Preset ids* `minus_12m | minus_3m | this_month | plus_3m | plus_12m |
     custom`; the deprecated `last_3_months`/`last_12_months` keys are no
     longer referenced (the integrator deletes them from the shared catalog
     once Android has switched). Nothing is persisted on web (unchanged).
  4. *Row.* `ChipRow` (`role="group"`, `aria-label` =
     `reports.range.picker_title`, `data-testid="report-range-chips"`),
     horizontal scroll, never wraps, labels never shrink; chips carry
     `aria-pressed`. Labels use U+2212 from the catalog.
  5. *Tests.* `reports-range` (order/default, the five-preset table on a
     fixed today, today-ends/starts rule, February bounds, clamp table incl.
     leap years and year roll-overs, local-not-UTC today),
     `reports-range-filter` (six chips in order en + hi, deprecated labels
     absent, active state + emitted range/id, Custom pickers, nowrap row);
     Playwright `reports-range-filter.spec.ts` at a 360 px phone viewport in
     guest mode (order, single line, −12 months pressed by default, tap +3
     months; screenshots in `test-results/reports-range-filter/`).

- **Delete a recorded payment — per-row trash, confirm, tombstone**
  (2026-10-13, owner feedback; shared strings
  `booking.payment.delete{,_confirm_title,_confirm_body,ed}` @ d8146b0; web +
  Android in parallel). Interpretations:
  1. *Surface.* Every row of the card's payment history (`data-testid`
     `payment-row`) gets a trash `IconButton` (`aria-label` + Tooltip =
     `booking.payment.delete`, error tone). Gate = `booking.record_payment`
     (owners resolve to true via `OWNER_PERMISSIONS`) AND the booking is not
     cancelled (a cancelled card's financials are frozen — no record/invoice
     either) AND the host wired `onDeletePayment`. Without the gate the button
     is ABSENT — hide, never grey (permission-sweep rule).
  2. *Flow.* Tap → `Dialog` titled `booking.payment.delete_confirm_title`,
     body `booking.payment.delete_confirm_body` with `{amount}` (Indian
     grouping; masked `₹•••` when `view_amounts` is false — the dialog is a
     financial figure too) and `{date}` (card date format); confirm button is
     `color="error"` labelled `common.action.delete` ("Delete" — the same words
     as the Android AlertDialog, ADR-105; the row tooltip `booking.payment.delete`
     stays on the trash icon only); Cancel never deletes.
     Confirm → `deletePayment` → snackbar `booking.payment.deleted` →
     `reloadBoth()`; the due is NEVER stored, so it recomputes from the
     remaining live payments on reload (`computeDue` filters `deleted_at`).
  3. *Write path.* `repo.deletePayment` = `updateWithOutbox` on
     `booking_payments` with `{deleted_at, updated_at}` (soft delete, never a
     hard delete; outbox op `delete`; `baseUpdatedAt: null` — the client type
     carries no `updated_at`, so replay applies the tombstone blindly, which
     is the right LWW outcome for a removal). Guest mode lands in Dexie via
     the local client's `update().eq('id')`. Reports
     (`fetchBookingsWithPayments`, `fetchPaymentsInRange`), the month summary
     and `buildInvoiceData` already filter `deleted_at IS NULL` — deleted
     payments vanish from totals, PDFs and CSVs with no further change.
  4. **RLS finding (server, shared `002_rls.sql`).** `booking_payments_update`
     is `using/with check has_perm(business_id,'booking','edit')` while INSERT
     is `record_payment`. A member holding `record_payment` WITHOUT `edit`
     therefore passes the UI gate but gets the UPDATE rejected (the outbox
     surfaces it as an `error` item). Owners and `edit` holders are
     unaffected. The Android track owns shared migration **013** aligning the
     UPDATE policy to `record_payment OR edit`; this repo does not duplicate
     it — deploy 013 before relying on member deletes. *(Reconcile 2026-10-13:
     shared `477822f` ships `013_payment_tombstone_by_recorder.sql` — one
     additive permissive UPDATE policy scoped to the live → tombstoned
     transition for `record_payment` holders; the submodule is bumped to it.)*
  5. *Tests.* `booking-payment-delete` (gating matrix: owner / record_payment
     member / edit+delete member hidden / cancelled hidden / no handler / no
     payments; dialog title + interpolated amount & date + error confirm +
     correct payment passed + dismiss + masked amount; due recomputation;
     online repo tombstone by id, never `.delete()`; guest Dexie end-to-end
     with `fetchPaymentsByBooking` and due 50k → 70k; offline outbox `delete`
     op). Playwright `booking-payment-delete.spec.ts` at a 360 px phone
     viewport in guest mode (advance 30k on a 1L booking → trash → dialog
     quotes 30,000 → cancel keeps → confirm → row gone, "No payments", due
     1,00,000, snackbar; survives reload; screenshots in
     `test-results/booking-payment-delete/`).

- **Expense against an event — revision 2: the EVENT party, "Show event",
  Expenses history on the card** (2026-10-13, owner feedback on the rev-1
  entry above; shared `docs/expense-against-event.md` rev 2 + migration 014
  `parties.booking_id` @ 8c7e7a0; web + Android in parallel). The expense is
  the EVENT's, not the customer's. Interpretations:
  1. *Event party name (§2.1) — ENGLISH, always.* `eventPartyName()`
     (`src/lib/expenses/bookingExpense.ts`) builds
     `{EventTypeLabel} - {dd-MMM-yyyy} - {CustomerName}` with ` - ` (U+002D)
     separators. The type label is `bookings.event_type` trimmed as stored
     (a preset label snapshot — a Hindi custom label stays Hindi, it is user
     data), EXCEPT a legacy built-in KEY (`findEventType` match) which maps to
     the preset's English label read from the BASE catalog
     `shared/strings/catalog.en.json` (41 frozen keys, imported statically —
     NOT the generated `messages/`, NOT `t()`: the name is stored data shared
     by every device and a locale-built name would mint two parties for one
     event). The date is pure string slicing of `start_date` with a fixed
     English month table (no `Date`/`Intl` → no timezone shift, no Devanagari
     digits); the customer name is trimmed with whitespace runs collapsed.
     The dialog shows this name read-only (`entry-party-name`) instead of
     the customer.
  2. *Resolution at SAVE (§2.2).* `resolveBookingParty` loads the business's
     LIVE parties once and runs, in order: `matchLinkedParty` (by
     `booking_id`, whatever the name — a rename or a customer-name edit
     follows the booking; earliest `created_at` among offline-race twins) →
     `matchLiveParty` (by `lower(trim(name))`; `booking_id` NOT back-filled)
     → `createParty(name, phone, business_related = TRUE, booking_id)`. The
     create needs `expenses.manage_parties`; without it
     `PartyCreateForbiddenError` carries the EVENT party name (shown in
     `expenses.entry.party_create_forbidden`) and nothing is written. Phone
     is never back-filled. **Step 5 (23505):** `insertWithOutbox` surfaces the
     server's `duplicate key … uq_parties_biz_name` as an `Error`;
     `resolveBookingParty` catches a unique-violation message, re-pulls and
     re-resolves from step 1 once, and only rethrows when the winner is still
     not visible. *Known limit:* an OFFLINE party create that later collides
     on replay is treated by the outbox as "already applied" (its existing
     23505 rule), so the dependent expense can land as an outbox error
     against a party id that never existed server-side — same posture as
     every other offline insert race today; not solved here.
  3. *`parties.booking_id` on the wire.* `PartyRecord.booking_id` is read via
     one `PARTY_COLUMNS` list (both party selects), coalesced to null
     (`normalizeParty`) for pre-014 servers / older guest rows, and PUT ON
     EVERY party insert (null for ordinary parties — `createParty` from the
     add-person dialog too), mirroring `expenses.booking_id` (rev 1 §4). The
     server column MUST exist before this build ships (PGRST204 on any party
     add otherwise) — owner handoff `~/.luminous/handoff/shared-014-owner-ddl.md`;
     README/AGENTS now say "through 014". Guest mode: Dexie stores are
     schemaless → no local migration. Reports' `fetchPartyNames` is left
     alone (`ReportParty` has no link; neither booking_id is a reporting
     dimension, §4).
  4. *"Show event" (§3) replaces the event chip.* Party-ledger rows with
     `booking_id` render a small outlined primary `Chip` (Event icon,
     `data-show-event`, `data-testid` `entry-show-event`) labelled
     `expenses.ledger.show_event` — an ACTION (ui-conventions §1), not
     MetadataText, not the retired `event_chip` text. The ledger HEADER of an
     event party (`party.booking_id`) shows the same control once, next to
     the name (`party-show-event`); `fetchLinkedBookings` now receives the
     party's link too. Gate = `booking.view` (owners always): without it the
     control is NOT rendered (rev 1 showed an inert chip — hide, never grey);
     an unresolvable booking (tombstoned / not pulled) omits it; a raw id is
     never shown. Tap (`stopPropagation` — the row is the edit affordance) →
     `router.push('/booking?open=<id>')`, the rev-1 deep link that switches
     to the month view at the booking's start month and opens the detail
     drawer ("navigates to the calendar on that date and opens the detail").
     `eventChipLabel`/`chipLabelFromNotes`/`customerFirstName` are deleted;
     `expenses.ledger.event_chip` is no longer referenced (the key stays in
     the catalog as deprecated per the contract and is removed one shared
     release later).
  5. *Expenses history (§3b).* `BookingDetail` gains `expenses`
     (`BookingExpenseRow[]`), `canViewExpenses`, `showExpenseAmounts`. The
     section (`data-testid` `expenses-history`) sits directly below Payment
     history, same `subtitle2` heading + `body2` rows: `date · notes` left
     (card date format, notes verbatim, single line, ellipsised), amount
     right at weight 500 like a payment row; a `received` row's amount takes
     the ledger's received tone (`success.main`). Footer `AmountRow`
     `booking.card.expenses_total` = `expensesHistoryTotal` (Σ paid −
     Σ received), same emphasis as *Paid*, INFORMATIONAL — `computeDue` is
     untouched. ENTIRELY hidden (no heading, divider or empty state) when
     there is no live linked expense or without `expenses.view`; amounts
     masked per `expenses.view_amounts` (`MaskedAmount`), dates/notes
     visible; rows are read-only (no button, no tap). Strictly
     `expenses.booking_id`-based (`fetchBookingExpenses`, live rows, sorted
     `expense_date desc, created_at desc` client-side by
     `sortExpensesNewestFirst` — the guest client's multi-column order is not
     relied on). The section is rendered after the marker guard so even a
     marker with a stray link would list it (markers cannot record one).
  6. *Wiring.* `fetchBusinessContext().expensePermissions` grows `view` and
     `view_amounts` (absent = true, owners always); `BookingScreen` fetches
     the open card's expenses per `detailId` (only with `expenses.view`;
     `fetchBookingExpenses` never throws — a lagging server just hides the
     section) and re-fetches after "Record expense" saves so the card lists
     the new entry immediately.
  7. *Tests.* `expense-against-event-logic` rewritten (English name builder:
     legacy keys → English label, Hindi/stored labels verbatim, no emoji,
     dd-MMM-yyyy incl. no Devanagari digits, whitespace collapse; link/name
     matchers with twins; `newPartyFromBooking` flags; newest-first sort +
     total; guest-store resolution by link after rename, by name without
     back-fill, create with `business_related=true` + `booking_id`, second
     save reuses, forbidden writes nothing with `{name}` = event party, 23505
     race re-resolves to the winner, `booking_id` on every party/expense
     insert, `fetchBookingExpenses` filters live + linked + sorted,
     `fetchLinkedBookings`); `party-ledger-show-event` replaces
     `party-ledger-event-chip` (row control + push, retired text absent, no
     control on plain rows, NOT rendered without booking.view, header control
     once on an event party with the party link in the lookup, unresolvable →
     omitted + no raw id, masked amounts); `record-expense-against-event`
     (event party name shown read-only, create flags, forbidden `{name}`,
     reuse by name and by LINK under a renamed party);
     `booking-expenses-history` (order + notes + amounts below Payment
     history, read-only, total 3,700 with Due unchanged at 70,000, hidden when
     empty, absent without `expenses.view`, masked rows + total);
     `business-context-expense-perms` extended with `view`/`view_amounts`.
     Playwright `record-expense-against-event.spec.ts` (360 px, guest): card
     without the section → prefilled dialog with the `… - dd-MMM-yyyy - Priya
     Sharma` name → save → Expenses history (1 row, total) → event party
     ledger with header + row "Show event", retired text absent → tap → back
     on the booking detail with the section; five screenshots in
     `test-results/record-expense-against-event/`.
