import {categoryOf, showcase} from '@/lib/showcase.mjs';
import {companyOrigin, companyPageUrl} from '@/lib/site-origin.mjs';
import {ResponsiveLink as Link} from '@/components/responsive-link';
import type {Locale} from '@/config/copy';
const apps:Record<string,string>={factory:'Onesa Factory',farmer:'Onesa Farmer',logistics:'Onesa Logistics',mobile:'Onesa Mobile','pasofi.mobile':'PasoFi',robot:'Onesa Robot',platform:'Onesa AI Platform'};

export function Highlights({locale,section}:{locale:Locale;section:string}) {
  const entries=showcase.filter(item=>categoryOf(item)===section);
  if (!entries.length) return null;
  return <div className="cards">{entries.map(entry=>
    <Link key={entry.slug} className="content-card" href={`/${locale}/${section}/${entry.slug}`}>
      <h2>{entry[locale][0]}</h2><p>{entry[locale][1]}</p>
    </Link>)}</div>;
}

export function Feature({entry,locale}:{entry:typeof showcase[number];locale:Locale}) {
  const [title,description,...body]=entry[locale];
  const section=categoryOf(entry);
  const url=companyPageUrl(companyOrigin(),locale,`/${section}/${entry.slug}`);
  const host=entry.app==='ai'?'platform':entry.app==='pasofi'?'pasofi.mobile':entry.app;
  const app=host?{label:apps[host],href:'https://'+host+'.onesa.eu/'}:null;
  const organization={'@type':'Organization',name:'Onesa UG',url:companyOrigin()};
  const record={'@context':'https://schema.org',url,description,inLanguage:locale,
    ...(app ? {'@type':'WebPage',name:title,about:{'@type':'SoftwareApplication',name:app.label,url:app.href}}
      : {'@type':'Article',headline:title,author:organization,mainEntityOfPage:url}),publisher:organization};
  return <main id="main" className="section">
    <script type="application/ld+json" dangerouslySetInnerHTML={{__html:JSON.stringify(record).replace(/</g,'\\u003c')}}/>
    <article className="prose">
      <p className="eyebrow">ONESA UG</p><h1>{title}</h1><p>{description}</p>
      {body.map(paragraph=><p key={paragraph}>{paragraph}</p>)}
      {app && <p><a href={app.href}>{app.label} ↗</a></p>}
      <p><Link href={`/${locale}/${section}`}>{entry.app ? (locale==='de'?'Alle Produkte':'All products') : (locale==='de'?'Alle Nachrichten':'All news')}</Link></p>
    </article>
  </main>;
}
