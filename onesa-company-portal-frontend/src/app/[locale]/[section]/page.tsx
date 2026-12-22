import {productDescription} from '@/lib/product-description';
import {careers,careersStatus} from '@/lib/careers';
import {enquiryTopic} from '@/config/enquiry-topics';
import {TechnologyTopicAnchor} from '@/components/technology-topic-anchor';
import {technologyTopics} from '@/config/technology';
import {TechnologyTopic} from '@/components/technology-topic';
import {companyMetadata,sectionTitle,sectionDescription} from '@/lib/metadata';
import {ResponsiveLink as Link} from '@/components/responsive-link';
import {ContentCard} from '@/components/content-card';
import {ProductOverview} from '@/components/product-overview';
import {IndustryOverview,CompanyEditorialImage} from '@/components/industry-overview';
import {CompanyStory,PlatformApproach} from '@/components/company-story';
import {notFound} from 'next/navigation';
import {copy,type Locale} from '@/config/copy';
import {ContactForm} from '@/components/contact-form';
import {publicServerApi,optionalMetadata} from '@/lib/api/server';
import {cache,Suspense} from 'react';
import type {Metadata} from 'next';
import {CompanyDetails,LegalNotice} from '@/components/company-details';
import {AccessibilityInformation,CookieInformation,PrivacyController,PrivacySummary} from '@/components/legal-pages';

const contentFeed = (query: {locale: Locale; kind?: 'product' | 'article' | 'job' | 'research'; search: string; category?: string; page: number; limit: number}) =>
  publicServerApi().GET('/api/v1/public/content', {params: {query}}).catch(() => null);
const managedPage = cache((locale: Locale, section: string) =>
  publicServerApi().GET('/api/v1/public/content/{kind}/{locale}/{slug}', {params: {path: {kind: 'page', locale, slug: section}}}).catch(() => null));

const sections = ['about','products','technology','industries','research','partnerships','careers','news','contact','impressum','privacy','cookies','accessibility','search'];
const kinds = {products: 'product', news: 'article', careers: 'job', research: 'research'} as const;
const pageSize = 20;

/** Short page headings for sections outside the main navigation. Soft hyphens let long words break on phones. */
const headings: Record<string, Record<Locale, string>> = {
  impressum: {en: 'Legal Notice', de: 'Impressum'},
  privacy: {en: 'Privacy information', de: 'Daten\u00adschutz\u00adhinweise'},
  cookies: {en: 'Cookies', de: 'Cookies'},
  accessibility: {en: 'Accessibility', de: 'Barrierefreiheit'},
  search: {en: 'Search', de: 'Suche'},
};

export async function generateMetadata({params, searchParams}: {
  params: Promise<{locale: Locale; section: string}>;
  searchParams: Promise<{topic?: string}>;
}): Promise<Metadata> {
  const {locale, section} = await params;
  if ((locale !== 'en' && locale !== 'de') || !sections.includes(section)) notFound();
  const filters = await searchParams;
  if (section === 'technology' && filters.topic) {
    const selected = technologyTopics(locale).find(topic => topic.id === filters.topic);
    if (!selected) notFound();
    return companyMetadata({locale, path: `/technology?topic=${selected.id}`, title: selected.title, description: selected.introduction});
  }
  const managed = (await optionalMetadata(managedPage(locale, section)))?.data;
  // Company particulars always come from the approved company record.
  const legal = section === 'impressum';
  const title = legal ? sectionTitle(locale, section) : managed?.metadata.seoTitle || managed?.title || sectionTitle(locale, section);
  const description = section === 'products' ? productDescription(locale, managed?.metadata.seoDescription)
    : legal ? sectionDescription(locale, section)
    : managed?.metadata.seoDescription || managed?.summary || sectionDescription(locale, section);
  const metadata = companyMetadata({locale, path: `/${section}`, title, description});
  return section === 'search' ? {...metadata, robots: {index: false, follow: true}} : metadata;
}

export default async function Section({params, searchParams}: {
  params: Promise<{locale: Locale; section: string}>;
  searchParams: Promise<{q?: string; category?: string; page?: string; topic?: string}>;
}) {
  const {locale, section} = await params;
  if ((locale !== 'en' && locale !== 'de') || !sections.includes(section)) notFound();
  const t = copy[locale], de = locale === 'de';
  const title = t.nav[section as keyof typeof t.nav] || headings[section][locale];
  const kind = kinds[section as keyof typeof kinds];
  const filters = await searchParams;
  if (section === 'technology' && filters.topic) {
    const selected = technologyTopics(locale).find(topic => topic.id === filters.topic);
    if (!selected) notFound();
    return <TechnologyTopic locale={locale} topic={selected}/>;
  }
  const search = filters.q, category = filters.category?.slice(0, 100);
  const page = /^[1-9]\d{0,3}$/.test(filters.page || '') ? Number(filters.page) : 1;
  const searching = section === 'search';
  const result = kind || (searching && search?.trim())
    ? contentFeed({locale, kind, search: search || '', category: category || undefined, page, limit: pageSize}) : null;
  const managed = managedPage(locale, section);
  return <main id="main">
    {section === 'products'
      ? <SectionHero locale={locale} section={section} title={title} managed={await optionalMetadata(managed)}/>
      : <Suspense fallback={<SectionHero locale={locale} section={section} title={title}/>}><ManagedHero content={managed} locale={locale} section={section} title={title}/></Suspense>}
    <section className="section page-content">
      <Suspense fallback={null}><ManagedBody content={managed} locale={locale} section={section}/></Suspense>
      {section === 'products' && <ProductOverview locale={locale}/>}
      {section === 'about' && <CompanyStory locale={locale}/>}
      {section === 'technology' && <><PlatformApproach locale={locale}/><TechnologyList locale={locale}/></>}
      {section === 'industries' && <IndustryOverview locale={locale}/>}
      {section === 'research' && <CompanyEditorialImage locale={locale} subject="research"/>}
      {section === 'contact' && <div className="two-columns">
        <EnquiryIntroduction locale={locale} title={t.talk}/>
        <ContactForm locale={locale} category="general" topic={enquiryTopic(filters.topic)}/>
      </div>}
      {section === 'partnerships' && <div className="two-columns">
        <PartnershipIntroduction locale={locale}/>
        <ContactForm locale={locale} category="partnership" topic={enquiryTopic(filters.topic) || 'partnership'}/>
      </div>}
      {searching && <form className="feed-controls" role="search">
        <label>{de ? 'Veröffentlichte Inhalte durchsuchen' : 'Search published content'}<input name="q" type="search" defaultValue={search} maxLength={200}/></label>
        <button className="button">{title}</button>
      </form>}
      {section === 'careers' && <CareersGuide locale={locale}/>}
      {result && <Suspense fallback={<p className="empty-state" role="status">{de ? 'Veröffentlichte Inhalte werden geladen…' : 'Loading published content…'}</p>}>
        <SectionFeed result={result} locale={locale} section={section} page={page} search={search} category={category}/>
      </Suspense>}
      {section === 'careers' && <div className="page-closing"><CompanyEditorialImage locale={locale} subject="careers"/></div>}
      {section === 'impressum' && <LegalNotice locale={locale}/>}
      {section === 'cookies' && <CookieInformation locale={locale}/>}
      {section === 'accessibility' && <AccessibilityInformation locale={locale}/>}
    </section>
  </main>;
}

type ManagedContent = ReturnType<typeof managedPage>;
function SectionHero({locale, section, title, managed}: {locale: Locale; section: string; title: string; managed?: Awaited<ManagedContent>}) {
  const page = section === 'impressum' ? undefined : managed?.data;
  return <section className="page-hero section">
    <p className="eyebrow">Onesa UG</p>
    <h1>{page?.title || title}</h1>
    <p>{page?.summary || (section === 'products' ? copy[locale].productsIntro : sectionDescription(locale, section))}</p>
  </section>;
}
async function ManagedHero({content, ...props}: {content: ManagedContent; locale: Locale; section: string; title: string}) {
  return <SectionHero {...props} managed={await content}/>;
}
async function ManagedBody({content, locale, section}: {content: ManagedContent; locale: Locale; section: string}) {
  const managed = await content;
  return <>
    {managed?.data && section !== 'impressum' && <div className="prose managed-copy">{managed.data.body.split('\n\n').map((paragraph, index) => <p key={index}>{paragraph}</p>)}</div>}
    {section === 'privacy' && <><PrivacyController locale={locale}/>{!managed?.data && <PrivacySummary locale={locale}/>}</>}
  </>;
}

function TechnologyList({locale}: {locale: Locale}) {
  return <>
    <div className="capability-grid technology-capabilities">{technologyTopics(locale).map((topic, i) =>
      <article className="capability" key={topic.id} aria-labelledby={topic.id}>
        <span className="index">0{i + 1}</span>
        <h2 id={topic.id} tabIndex={-1}>{topic.title}</h2>
        <div className="capability-description"><p>{topic.introduction}</p><p>{topic.detail}</p></div>
      </article>)}</div>
    <TechnologyTopicAnchor/>
  </>;
}

function EnquiryIntroduction({locale, title}: {locale: Locale; title: string}) {
  const de = locale === 'de';
  const steps = de
    ? ['Ihr Ziel und wer die Lösung nutzen soll', 'Vorhandene Systeme, Daten oder Unterlagen', 'Ihr Zeitrahmen, falls es einen gibt']
    : ['Your goal, and who will use the result', 'Existing systems, data or documents', 'Your timeframe, if you have one'];
  return <div>
    <h2>{title}</h2>
    <p>{de ? 'Beschreiben Sie Ihre Anforderungen, Ihre Organisation und das gewünschte Ergebnis.' : 'Tell us about your requirements, your organization and the outcome you want to achieve.'}</p>
    <h3>{de ? 'Hilfreich für unsere Antwort' : 'What helps us answer'}</h3>
    <ul className="plain-list">{steps.map(step => <li key={step}>{step}</li>)}</ul>
    <p>{de ? 'Sie interessieren sich für eine Stelle?' : 'Interested in a position?'} <Link href={`/${locale}/careers`}>{de ? 'Zur Karriereseite' : 'Go to careers'}</Link></p>
  </div>;
}

function PartnershipIntroduction({locale}: {locale: Locale}) {
  const de = locale === 'de';
  return <div>
    <h2>{de ? 'Gemeinsame Ideen. Neue Möglichkeiten.' : 'Shared ideas. New possibilities.'}</h2>
    <p>{de ? 'Beschreiben Sie Ihre Anforderungen, Ihre Organisation und das gewünschte Ergebnis.' : 'Tell us about your requirements, your organization and the outcome you want to achieve.'}</p>
    <h3>{de ? 'Mögliche Zusammenarbeit' : 'Where we can collaborate'}</h3>
    <p>{de ? 'Besprechen Sie eine Anwendungsintegration, einen Wissensablauf oder eine Forschungsfrage. Beschreiben Sie Ihren Beitrag und Ihr Evaluierungsziel; den Umfang legen wir gemeinsam fest.' : 'Discuss an application integration, a knowledge workflow or a research question. Tell us what you can contribute and what you want to evaluate; we will establish the scope together.'}</p>
    <CompanyEditorialImage locale={locale} subject="partnerships"/>
    <CompanyDetails locale={locale}/>
  </div>;
}

function CareersGuide({locale}: {locale: Locale}) {
  const guide = careers[locale];
  return <>
    <div className="two-columns">
      <div><h2>{guide.work}</h2><p>{guide.description}</p><Link className="text-link" href={`/${locale}/products`}>{guide.products} <span aria-hidden="true">→</span></Link></div>
      <div><h2>{guide.apply}</h2><p>{guide.instructions}</p><Link className="text-link" href={`/${locale}/privacy`}>{guide.privacy} <span aria-hidden="true">→</span></Link></div>
    </div>
    <h2 className="block-heading">{guide.listings}</h2>
  </>;
}

async function SectionFeed({result: pending, locale, section, page, search, category}: {
  result: ReturnType<typeof contentFeed>; locale: Locale; section: string; page: number; search?: string; category?: string;
}) {
  const data = (await pending)?.data, t = copy[locale], de = locale === 'de';
  const filtered = Boolean(search || category), total = data?.total || 0;
  if (section === 'products' && !data?.items.length) return null;
  const pageLink = (number: number) =>
    `/${locale}/${section}?${new URLSearchParams({...(search ? {q: search} : {}), ...(category ? {category} : {}), page: String(number)})}`;
  const empty = section === 'careers' ? careersStatus(locale, data?.total, filtered)
    : !data ? (de ? 'Der Inhaltsdienst ist vorübergehend nicht verfügbar. Bitte versuchen Sie es später erneut.' : 'Content service is temporarily unavailable. Please try again.')
    : filtered ? (de ? 'Keine Ergebnisse entsprechen diesen Filtern.' : 'No results match these filters.')
    : section === 'research' ? t.noResearch : t.noNews;
  return <>
    {section === 'products' && <h2 className="block-heading">{de ? 'Produkte im Detail' : 'Products in detail'}</h2>}
    {['news', 'research'].includes(section) && (filtered || total > 4) && <form className="feed-controls">
      <label>{de ? 'Suche' : 'Search'}<input name="q" defaultValue={search} maxLength={200}/></label>
      <label>{de ? 'Kategorie' : 'Category'}<input name="category" defaultValue={category} maxLength={100}/></label>
      <button className="button">{de ? 'Filtern' : 'Filter'}</button>
      {filtered && <Link className="text-link" href={`/${locale}/${section}`}>{de ? 'Filter zurücksetzen' : 'Reset filters'}</Link>}
    </form>}
    {data?.items.length
      ? <div className="cards">{data.items.map(item => <ContentCard key={item.id} item={item} locale={locale}/>)}</div>
      : <div className="empty-state"><p>{empty}</p>
        {data && total === 0 && section === 'research' && !filtered && <Link className="text-link" href="https://docs.onesa.eu/docs/public/ai-platform">{de ? 'Plattformleitfaden lesen' : 'Explore the platform guide'} <span aria-hidden="true">→</span></Link>}
      </div>}
    {(page > 1 || total > pageSize) && data && <nav className="pagination" aria-label={de ? 'Ergebnisseiten' : 'Result pages'}>
      {page > 1 && <Link className="button secondary" href={pageLink(page - 1)}>{de ? 'Zurück' : 'Previous'}</Link>}
      <span>{de ? 'Seite' : 'Page'} {page} · {total} {de ? 'Ergebnisse' : 'results'}</span>
      {page * pageSize < total && <Link className="button secondary" href={pageLink(page + 1)}>{de ? 'Weiter' : 'Next'}</Link>}
    </nav>}
  </>;
}
