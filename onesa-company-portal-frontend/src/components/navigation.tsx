'use client';
import {LanguageSwitch} from '@/components/language-switch';
import {ResponsiveLink as Link} from '@/components/responsive-link';
import {OnesaWordmark} from '@/components/onesa-wordmark';
import {usePathname,useSearchParams} from 'next/navigation';
import {useRef,useEffect} from 'react';
import {copy,type Locale} from '@/config/copy';
import {activeSection,languageSwitchPath,primarySections} from '@/lib/site-navigation';
export function Navigation({locale}:{locale:Locale}) {
  const mobile = useRef<HTMLDetailsElement>(null);
  const header = useRef<HTMLElement>(null);
  useEffect(() => {
    const element = header.current;
    if (!element) return;
    const root = document.documentElement, name = '--onesa-header-height';
    const previous = root.style.getPropertyValue(name);
    let measured = '';
    const measure = () => {
      const height = element.getBoundingClientRect().height;
      if (Number.isFinite(height) && height > 0) {
        measured = height + 'px'; root.style.setProperty(name, measured);
      }
    };
    measure();
    const observer = new ResizeObserver(measure); observer.observe(element);
    return () => { observer.disconnect(); if (root.style.getPropertyValue(name) === measured) { if (previous) root.style.setProperty(name, previous); else root.style.removeProperty(name); } };
  }, []);
  const path = usePathname(), search=useSearchParams();
  const languagePath = languageSwitchPath(path, locale, search);
  const current = activeSection(path, locale);
  const navigationLabel = locale === 'de' ? 'Hauptnavigation' : 'Main navigation';
  function closeMobile() {
    if (mobile.current) mobile.current.open = false;
  }
  function links(close?: () => void) {
    return <>
      {primarySections.map(key => <Link key={key} href={`/${locale}/${key}`} aria-current={current === key ? 'page' : undefined} onClick={close}>{copy[locale].nav[key]}</Link>)}
      {/* No close here: the mobile menu stays until the other language replaces it, so the slide is seen. */}
      <LanguageSwitch locale={locale} href={languagePath}/>
    </>;
  }
  return <header ref={header} className="site-header">
    <OnesaWordmark as={Link} href={`/${locale}`}/>
    <nav id="main-nav" className="desktop-navigation" aria-label={navigationLabel}>{links()}</nav>
    <details className="mobile-navigation" ref={mobile} onKeyDown={event => {
      if (event.key === 'Escape' && mobile.current?.open) {
        event.preventDefault();
        closeMobile();
        mobile.current.querySelector('summary')?.focus();
      }
    }}>
      <summary className="mobile-toggle" role="button" aria-controls="mobile-main-nav">
        <span className="menu-closed-label">{locale === 'de' ? 'Menü' : 'Menu'}</span>
        <span className="menu-open-label">{locale === 'de' ? 'Schließen' : 'Close'}</span>
      </summary>
      <nav id="mobile-main-nav" aria-label={navigationLabel}>{links(closeMobile)}</nav>
    </details>
  </header>;
}
