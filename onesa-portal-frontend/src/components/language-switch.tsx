'use client';
import {useLinkStatus} from 'next/link';
import {useLayoutEffect,useRef,useState} from 'react';
import {ResponsiveLink as Link} from '@/components/responsive-link';
import type {Locale} from '@/config/copy';

const languages: {code: Locale; name: string}[] = [{code: 'en', name: 'English'}, {code: 'de', name: 'Deutsch'}];

// A language change replaces the whole page, header included. This outlives the
// old header, so the new one continues the slide instead of jumping to its end.
let marker: {side: Locale; movedAt: number} | undefined;
function elapsedSinceMove(side: Locale) {
  if (!marker) marker = {side, movedAt: -Infinity};
  else if (marker.side !== side) marker = {side, movedAt: performance.now()};
  return performance.now() - marker.movedAt;
}

function PendingSignal({onChange}: {onChange: (pending: boolean) => void}) {
  const {pending} = useLinkStatus();
  useLayoutEffect(() => onChange(pending), [pending,onChange]);
  return null;
}

/** EN and DE keep their places; only the marker moves. It starts on the click
 *  and returns when the visitor goes elsewhere before the page has loaded. */
export function LanguageSwitch({locale, href}: {locale: Locale; href: string}) {
  const [pending, setPending] = useState(false);
  const moving = useRef<HTMLSpanElement>(null);
  const other = locale === 'en' ? 'de' : 'en';
  const side = pending ? other : locale;
  useLayoutEffect(() => {
    const element = moving.current, elapsed = elapsedSinceMove(side);
    if (!element || !Number.isFinite(elapsed)) return;
    element.dataset.from = side === 'en' ? 'de' : 'en';
    for (const animation of element.getAnimations()) animation.currentTime = elapsed;
  }, [side]);
  return <span className="language-switch">
    {languages.map(({code, name}) => code === locale
      ? <span key={code} className="language-label" aria-hidden="true">{code.toUpperCase()}</span>
      : <Link key={code} className="language-label language" href={href} hrefLang={code} lang={code} title={name}>{code.toUpperCase()}<PendingSignal onChange={setPending}/></Link>)}
    {/* A second, highlighted copy of both labels, clipped to the selected side. */}
    <span ref={moving} className="language-marker" data-side={side} aria-hidden="true">
      {languages.map(({code}) => <span key={code} className="language-label">{code.toUpperCase()}</span>)}
    </span>
  </span>;
}
