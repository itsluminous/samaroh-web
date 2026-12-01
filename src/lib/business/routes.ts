/**
 * Routes of the multi-business flows (locale-less; the i18n router prefixes
 * the locale).
 */

/** The §4.1 home tab: the root's fallback landing and the join step's Not now. */
export const HOME_ROUTE = '/booking';

/** First-sign-in "Choose a business" page (2+ usable businesses, no usable remembered choice). */
export const CHOOSE_BUSINESS_ROUTE = '/business/choose';

/** Create new business (from the switcher footer and the picker's last row). */
export const CREATE_BUSINESS_ROUTE = '/business/new';

/** `?intent=` value: sign in first to create a business (guest mode's Create new business). */
export const CREATE_INTENT = 'create_business';

/** Where guest mode's Create new business goes: sign-in with the create-needs-account notice. */
export const SIGN_IN_TO_CREATE_ROUTE = `/sign-in?intent=${CREATE_INTENT}`;

/** `?step=` value: the sign-in page resumes the live session on its join / invitations step. */
export const JOIN_STEP = 'join';

/**
 * Where the app root sends a signed-in account with no usable business but
 * pending invitations (the sign-up confirmation link, the installed app, any
 * way in that skips the password form): the sign-in page's join step.
 */
export const SIGN_IN_JOIN_ROUTE = `/sign-in?step=${JOIN_STEP}`;
