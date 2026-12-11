'use client';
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
  const next = locale === 'en' ? 'de' : 'en';
  const languagePath = languageSwitchPath(path, locale, search);
  const current = activeSection(path, locale);
  const navigationLabel = locale === 'de' ? 'Hauptnavigation' : 'Main navigation';
  function closeMobile() {
    if (mobile.current) mobile.current.open = false;
  }
  function links(close?: () => void) {
    return <>
      {primarySections.map(key => <Link key={key} href={`/${locale}/${key}`} aria-current={current === key ? 'page' : undefined} onClick={close}>{copy[locale].nav[key]}</Link>)}
      <span className="language-switch">
        <span className="language-current" aria-hidden="true">{locale.toUpperCase()}</span>
        <Link className="language" href={languagePath} hrefLang={next} lang={next} title={next === 'de' ? 'Deutsch' : 'English'} onClick={close}>{next.toUpperCase()}</Link>
      </span>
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
