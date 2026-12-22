import type {Metadata} from 'next';
import '@/styles/onesa-portal-base.css';
import '@/styles/site.css';
import {OnesaWordmark} from '@/components/onesa-wordmark';

export const metadata: Metadata = {title: 'Page not found', robots: {index: false, follow: false}};

export default function NotFound() {
  return <html data-onesa-product="company" lang="en"><head><meta name="color-scheme" content="light dark"/></head><body>
    <div className="not-found-shell">
      <header><OnesaWordmark href="/en"/></header>
      <main id="main" className="not-found">
        <p className="eyebrow">404</p>
        <h1>Page not found</h1>
        <p>This page may have moved, or the link may be incomplete. These pages can help you continue.</p>
        <p lang="de">Diese Seite wurde möglicherweise verschoben oder der Link ist unvollständig.</p>
        <nav aria-label="Helpful pages">
          <a className="button" href="/en">Return to Onesa <span aria-hidden="true">→</span></a>
          <a href="/en/products">Products</a>
          <a href="/en/contact">Contact</a>
          <a href="/de" hrefLang="de" lang="de">Deutsche Startseite</a>
        </nav>
      </main>
    </div>
  </body></html>;
}
