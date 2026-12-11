import type {ElementType} from 'react';

/**
 * The Onesa UG lockup for every Portal surface: "onesa" with a small boxed UG
 * (Onesa brand lockup standard, 2026-12-11). Its geometry lives in the
 * `.wordmark` rule of onesa-portal-base.css. The link carries the one
 * accessible name, so the visible parts are not read separately.
 */
export function OnesaWordmark({href, as: Anchor = 'a'}: {href: string; as?: ElementType}) {
  return <Anchor className="wordmark" href={href} aria-label="Onesa UG">onesa<span>UG</span></Anchor>;
}
