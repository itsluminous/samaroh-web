'use client';

/**
 * The screen the Menu was opened from (`/menu?from=<screenId>`, set by the
 * title-bar kebab and the rail's Menu item), validated against the guide's
 * screen ids; null when absent or unknown.
 *
 * Read from `window.location` once on mount, like useHighlightParam and for
 * the same reason: `useSearchParams()` would force a Suspense/CSR bailout on
 * the statically prerendered Menu page. Arriving with a different `from`
 * always remounts the Menu (it is only ever reached from another page; the
 * Menu links on the Menu home itself do not navigate).
 */
import { useEffect, useState } from 'react';
import { menuOriginFromSearch } from '@/lib/help/guide';

export function useMenuHelpOrigin(): string | null {
  const [origin, setOrigin] = useState<string | null>(null);
  useEffect(() => {
    setOrigin(menuOriginFromSearch(window.location.search));
  }, []);
  return origin;
}
