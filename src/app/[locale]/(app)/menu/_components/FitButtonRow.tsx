'use client';

import Box from '@mui/material/Box';
import type { SxProps, Theme } from '@mui/material/styles';
import { useLayoutEffect, useRef, type ReactNode } from 'react';

/**
 * Readable floor for shrunk button labels: 14px, the stock MUI button label at the
 * default (16px) browser font. A label never renders smaller than a standard button does
 * at normal text size, however large the browser font or long the (Hindi) label; with a
 * SMALLER browser font the floor scales down with it, so such rows can still shrink.
 */
export const MIN_BUTTON_LABEL_PX = 14;

/**
 * The label of a button inside a {@link FitButtonRow}: one line, measured and sized by
 * the row. Use it as the button's only text child.
 */
export function FitButtonLabel({ children }: { children: string }) {
  return (
    <Box
      component="span"
      data-fit-label=""
      sx={{
        display: 'block',
        flex: '1 1 auto',
        minWidth: 0,
        overflow: 'hidden',
        whiteSpace: 'nowrap',
        textOverflow: 'ellipsis',
        textAlign: 'center',
        '[data-fit-stacked] > * &': { whiteSpace: 'normal' },
      }}
    >
      {children}
    </Box>
  );
}

/**
 * A row of equally wide buttons whose labels stay on ONE line (Android `FitButtonRow`
 * parity): when any {@link FitButtonLabel} would overflow its button, EVERY label
 * shrinks to the same smaller size (floored at {@link MIN_BUTTON_LABEL_PX}), so a large
 * browser font or a long Hindi label never wraps one button while its neighbour sits on
 * one line. If even the floor does not fit, the buttons stack full-width at their full
 * size instead of truncating. Re-fits on resize (ResizeObserver), always measuring from
 * the inherited size in row layout, so growth restores the full size.
 */
export default function FitButtonRow({ children, sx }: { children: ReactNode; sx?: SxProps<Theme> }) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const row = ref.current;
    if (!row) {
      return;
    }
    const fit = () => {
      const labels = Array.from(row.querySelectorAll<HTMLElement>('[data-fit-label]'));
      // Measure in row layout at the inherited size, so repeated fits never compound.
      row.removeAttribute('data-fit-stacked');
      labels.forEach((el) => {
        el.style.fontSize = '';
      });
      // Fractional widths: integer scrollWidth rounds a sub-pixel overflow away while the
      // browser still draws the ellipsis. 1px guard, like Android's cell budget.
      const textWidth = (el: HTMLElement) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        // Environments without Range geometry (jsdom) fall back to the integer width.
        return typeof range.getBoundingClientRect === 'function' ? range.getBoundingClientRect().width : el.scrollWidth;
      };
      const room = (el: HTMLElement) => el.getBoundingClientRect().width - 1;
      let ratio = 1;
      let base = 0;
      for (const el of labels) {
        const available = room(el);
        const needed = textWidth(el);
        base = Math.max(base, Number.parseFloat(window.getComputedStyle(el).fontSize));
        if (available > 0 && needed > available) {
          ratio = Math.min(ratio, available / needed);
        }
      }
      if (ratio >= 1 || !Number.isFinite(base) || base <= 0) {
        return;
      }
      // Start at the proportional size, then step down 2% at a time while hinting /
      // rounding still overflows any label; below the floor, stack instead.
      const rootPx = Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16;
      const floor = Math.min(MIN_BUTTON_LABEL_PX * Math.min(1, rootPx / 16), base);
      const overflows = () => labels.some((el) => textWidth(el) > room(el));
      let fitted = base * ratio;
      for (;;) {
        if (fitted < floor) {
          labels.forEach((el) => {
            el.style.fontSize = '';
          });
          row.setAttribute('data-fit-stacked', '');
          return;
        }
        labels.forEach((el) => {
          el.style.fontSize = `${fitted}px`;
        });
        if (!overflows()) {
          return;
        }
        fitted -= base * 0.02;
      }
    };
    fit();
    // Re-fit when the row's WIDTH changes (fitting changes only its height, so this never
    // re-enters itself) and when a label's TEXT changes (locale switch, new label) — not on
    // every parent render, nor on button ripples. Our own style writes are not observed.
    let lastWidth = row.getBoundingClientRect().width;
    const resize =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver((entries) => {
            const width = entries[entries.length - 1]?.contentRect.width ?? lastWidth;
            if (width !== lastWidth) {
              lastWidth = width;
              fit();
            }
          });
    resize?.observe(row);
    const inLabel = (node: Node | null) => !!(node instanceof Element ? node : node?.parentElement)?.closest('[data-fit-label]');
    const text =
      typeof MutationObserver === 'undefined'
        ? null
        : new MutationObserver((records) => {
            if (records.some((r) => inLabel(r.target))) {
              fit();
            }
          });
    text?.observe(row, { childList: true, characterData: true, subtree: true });
    return () => {
      resize?.disconnect();
      text?.disconnect();
    };
  }, []);

  return (
    <Box
      ref={ref}
      sx={[
        {
          display: 'flex',
          gap: 2,
          // 12px button sides (MUI large: 22px) leave the labels room before they shrink.
          '& > *': { flex: '1 1 0', minWidth: 0 },
          '& > .MuiButton-root': { px: 1.5 },
          '&[data-fit-stacked]': { flexDirection: 'column' },
        },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      {children}
    </Box>
  );
}
