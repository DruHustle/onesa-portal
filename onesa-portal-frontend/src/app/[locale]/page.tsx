import {HeroMedia} from '@/components/hero-media';
import {technologyTopics} from '@/config/technology';
import {HomeDrone,HomePlatform,HomeRobot} from '@/components/home-products';
import {IndustryProducts} from '@/components/industry-products';
import {IndustrialAI} from '@/components/industrial-ai';
import styles from './home.module.css';
import {company} from '@/config/company';
import {companyMetadata} from '@/lib/metadata';
import {companyOrigin} from '@/lib/site-origin.mjs';
import {notFound} from 'next/navigation';
import {ResponsiveLink as Link} from '@/components/responsive-link';
import {copy,industries,type Locale} from '@/config/copy';
import {publicServerApi} from '@/lib/api/server';
import {Suspense} from 'react';
import type {Metadata} from 'next';
import {ContentCard} from '@/components/content-card';
export async function generateMetadata({params}:{params:Promise<{locale:Locale}>}):Promise<Metadata>{const {locale}=await params;if(locale!=='en'&&locale!=='de')notFound();return companyMetadata({locale});}
export default async function Home({params}:{params:Promise<{locale:Locale}>}) {
  const {locale}=await params;
  if(locale!=='en'&&locale!=='de')notFound();
  const t=copy[locale],de=locale==='de';
  const result=loadContent(locale,'article'),pages=loadContent(locale,'page');
  const origin=companyOrigin();
  return <main id="main" className={`home-page ${styles.home}`}>
    <section className={`hero ${styles.hero}`} aria-labelledby="home-title">
      <HeroMedia className={styles.heroImage}/>
      <div className={styles.opening}>
        <div className={styles.heroHeading}>
          <p className={`eyebrow ${styles.heroEyebrow}`}>ONESA UG</p>
          <h1 id="home-title">Onesa.<br/>{de?<>Wir entwickeln <span className={styles.heroAccent}>die Zukunft.</span></>:<>Engineering <span className={styles.heroAccent}>what comes next.</span></>}</h1>
          <Link className={`button ${styles.primary}`} href={`/${locale}/about`}>{de?'Onesa kennenlernen':'Discover Onesa'}<span aria-hidden="true">→</span></Link>
        </div>
        <div className={styles.heroCompany}>
          <p className="hero-intro">{t.heroLine}</p>
          <div className={styles.heroFooter}><span aria-hidden="true">↓</span></div>
        </div>
      </div>
    </section>
    <section id="company-introduction" className={`section two-columns ${styles.company}`}>
      <div><p className="eyebrow">{de?'ÜBER ONESA UG':'ABOUT ONESA UG'}</p><h2>{de?'Große Ideen, sorgfältig entwickelt.':'Big ideas, carefully engineered.'}</h2></div>
      <div>
        <p className="lead">{de?'Verlässliche Software, die komplexe Herausforderungen in Fortschritt verwandelt.':'Dependable software that turns complex challenges into progress.'}</p>
        <p>{de?'Wir entwickeln eine KI-Plattform, Simulatoren für Roboter und Lieferdrohnen sowie Software für Fabriken, Logistik und Landwirtschaft.':'We are building an AI platform, simulators for robots and delivery drones, and software for factories, logistics and farming.'}</p>
        <div className="link-row"><Link className="text-link" href={`/${locale}/products`}>{de?'Unsere Produkte':'Explore our products'} <span aria-hidden="true">→</span></Link><Link className="text-link" href={`/${locale}/about`}>{de?'Unser Unternehmen':'Our company'} <span aria-hidden="true">→</span></Link></div>
      </div>
    </section>
    <HomePlatform locale={locale}/>
    <HomeRobot locale={locale}/>
    <HomeDrone locale={locale}/>
    <div className="section"><IndustrialAI locale={locale} compact/></div>
    <IndustryProducts locale={locale} preview/>
    <section id="capabilities" className="section">
      <div className="section-head"><p className="eyebrow">{de?'DIE TECHNOLOGIE':'THE TECHNOLOGY'}</p><h2>{t.capabilities}</h2><p>{t.capText}</p></div>
      <div className="capability-grid">{technologyTopics(locale).slice(0,4).map((topic,i)=><Link href={`/${locale}/technology?topic=${topic.id}`} className="capability" key={topic.id}><span className="index">0{i+1}</span><h3>{topic.title}</h3><span className="card-arrow" aria-hidden="true">→</span></Link>)}</div>
    </section>
    <section className={`section band two-columns ${styles.company}`} aria-labelledby="industry-directions">
      <div><p className="eyebrow">{t.nav.industries}</p><h2 id="industry-directions">{de?'Eine Grundlage. Viele Horizonte.':'One foundation. Many frontiers.'}</h2><p>{de?'Dieselbe Technik hilft in ganz unterschiedlichen Branchen weiter. Sehen Sie, wo wir ansetzen.':'The same engineering helps in very different industries. See where we are putting it to work.'}</p><Link className="text-link" href={`/${locale}/industries`}>{de?'Alle Branchen':'All industries'} <span aria-hidden="true">→</span></Link></div>
      <div><div className={`industry-list ${styles.visualIndustries}`}>{industries[locale].map((name,index)=>{const topic=['enterprise','industrial','manufacturing','travel','commerce','finance'][index];return <Link href={`/${locale}/industries#industry-${topic}`} key={name}><img src={`/images/industry-${topic}-480.webp`} width="480" height="320" alt="" loading="lazy" decoding="async"/><span>{name}</span><span aria-hidden="true">→</span></Link>;})}</div></div>
    </section>
    <Suspense fallback={null}><HomepageContent content={pages}/></Suspense>
    <section className="section"><div className="section-head"><p className="eyebrow">{de?'NEUIGKEITEN':'UPDATES'}</p><h2>{t.latest}</h2></div><Suspense fallback={<div className="empty-state" role="status"><p>{de?'Aktuelle Meldungen werden geladen…':'Loading latest news…'}</p></div>}><LatestNews content={result} locale={locale}/></Suspense><div className="link-row section-links"><Link className="text-link" href={`/${locale}/news`}>{de?'Alle Neuigkeiten':'All news'} <span aria-hidden="true">→</span></Link><Link className="text-link" href={`/${locale}/research`}>{t.nav.research} <span aria-hidden="true">→</span></Link></div></section>
    <section className={`cta section ${styles.contact}`}><p className="eyebrow">{de?'MIT UNS ENTWICKELN':'BUILD WITH US'}</p><h2>{de?'Bringen Sie uns Ihre schwierigste Aufgabe.':'Bring us your toughest problem.'}</h2><Link className="button" href={`/${locale}/contact?topic=industrial`}>{t.talk}<span aria-hidden="true">→</span></Link></section>
    {process.env.PUBLIC_RELEASE_ENABLED==='true'&&<script type="application/ld+json" dangerouslySetInnerHTML={{__html:JSON.stringify({'@context':'https://schema.org','@type':'Organization',name:company.legalName,url:origin,email:company.email,telephone:company.telephone,address:{'@type':'PostalAddress',streetAddress:'Steinhofweg 47',postalCode:'69123',addressLocality:'Heidelberg',addressCountry:'DE'}}).replace(/</g,'\\u003c')}}/>}
  </main>;
}

function loadContent(locale: Locale, kind: 'article' | 'page') {
  return publicServerApi().GET('/api/v1/public/content', {params: {query: {
    locale, kind, limit: kind === 'article' ? 3 : 1,
    ...(kind === 'page' ? {search: 'homepage'} : {}),
  }}}).catch(() => null);
}

async function HomepageContent({content}: {content: ReturnType<typeof loadContent>}) {
  const pages = await content;
  return <>{pages?.data?.items.map(p => <section className="section" key={p.id}>
    <p className="eyebrow">{p.title}</p>
    <div className="prose">{p.body.split('\n\n').map((text, i) => <p key={i}>{text}</p>)}</div>
  </section>)}</>;
}

async function LatestNews({content, locale}: {content: ReturnType<typeof loadContent>; locale: Locale}) {
  const result = await content;
  const t = copy[locale];
  return result?.data?.items.length
    ? <div className="cards">{result.data.items.map(item => <ContentCard key={item.id} item={item} locale={locale}/>)}</div>
    : <div className="empty-state"><p>{!result
      ? (locale === 'en' ? 'The news service is temporarily unavailable. Please try again.' : 'Der Nachrichtendienst ist vorübergehend nicht verfügbar.')
      : t.noNews}</p><Link className="text-link" href={`/${locale}/products`}>{t.nav.products} <span aria-hidden="true">→</span></Link></div>;
}
