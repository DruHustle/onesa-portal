import {PublicDocumentImage} from '@/components/public-document-image';
import {EditorialImage} from '@/components/editorial-image';
import {articlePreview} from '@/lib/news-stories';
import {companyMetadata} from '@/lib/metadata';
import {notFound} from 'next/navigation';
import {ResponsiveLink as Link} from '@/components/responsive-link';
import type {Metadata} from 'next';
import {publicServerApi} from '@/lib/api/server';
import {ApiError} from '@/lib/api/client';
import {cache} from 'react';
import type {Locale} from '@/config/copy';
import {ProductIllustration} from '@/components/product-illustration';
import {ArticleView} from '@/components/article-view';
import {ContentProse} from '@/components/content-prose';
import {contentEyebrow} from '@/lib/content-display';
import {structuredContent} from '@/lib/public-product.mjs';
import {companyOrigin,companyPageUrl} from '@/lib/site-origin.mjs';
import {productWebsite} from '@/config/portfolio';
import {ApplicationForm} from '@/components/application-form';
const missing=Symbol('missing published content');
const sectionBack={products:{en:'All products',de:'Alle Produkte'},news:{en:'All news',de:'Alle Neuigkeiten'},careers:{en:'All open positions',de:'Alle offenen Stellen'},research:{en:'All research',de:'Alle Forschungsthemen'}};
const kinds={products:'product',news:'article',careers:'job',research:'research'} as const;
// Primitive keys share a fresh resolution between head and body, never across requests.
const get=cache(async(locale:Locale,section:string,slug:string)=>{
  if(locale!=='en'&&locale!=='de')notFound();
  const kind=kinds[section as keyof typeof kinds];if(!kind)notFound();
  try {
    const result=await publicServerApi().GET('/api/v1/public/content/{kind}/{locale}/{slug}',{params:{path:{kind,locale,slug}}});
    return result.data||null;
  } catch(error) {
    if(error instanceof ApiError&&error.status===404)return missing;
    return null;
  }
});
export async function generateMetadata({params}: {params: Promise<{locale: Locale; section: string; slug: string}>}): Promise<Metadata> {
  const {locale, section, slug} = await params;
  const item = await get(locale, section, slug);
  const page = {locale, path: `/${section}/${encodeURIComponent(slug)}`, translated: false};
  if (!item || item === missing) {
    return {...companyMetadata(page), robots: {index: false, follow: false}};
  }
  const article = item.kind === 'article';
  return companyMetadata({
    ...page, article,
    title: item.metadata.seoTitle || item.title,
    description: item.metadata.seoDescription || item.summary,
    preview: article ? articlePreview(item, locale, companyOrigin()) : undefined,
  });
}

export default async function Detail({params}:{params:Promise<{locale:Locale;section:string;slug:string}>}){const p=await params;const item=await get(p.locale,p.section,p.slug);if(item===missing)notFound();if(!item)return <main id="main" className="section"><h1>{p.locale==='de'?'Inhalt vorübergehend nicht verfügbar':'Content is temporarily unavailable'}</h1><p>{p.locale==='de'?'Bitte versuchen Sie es erneut.':'Please try again.'}</p><a className="button" href={`/${p.locale}/${p.section}/${encodeURIComponent(p.slug)}`}>{p.locale==='de'?'Erneut versuchen':'Try again'}</a> <Link href={`/${p.locale}/${p.section}`}>← {p.locale==='de'?'Zurück':'Back'}</Link></main>;
  const url=companyPageUrl(companyOrigin(),p.locale,'/'+p.section+'/'+encodeURIComponent(p.slug));
  if(item.kind==='article')return <ArticleView item={item} locale={p.locale} url={url} structuredData={structuredContent(item,url,p.locale)}/>;
  const website=item.kind==='product'?productWebsite(item.slug):null;
  return <main id="main" className="section">
    {item.kind==='product'&&<script type="application/ld+json" dangerouslySetInnerHTML={{__html:structuredContent(item,url,p.locale)}}/>}
    <p className="eyebrow">{contentEyebrow(item.kind,item.metadata.category,p.locale)}</p><h1>{item.title}</h1><p className="lead">{item.summary}</p>{item.metadata.imageId&&<figure className="article-figure"><PublicDocumentImage id={item.metadata.imageId} alt={item.metadata.imageAlt||item.title}/>{(item.metadata.imageCaption||item.metadata.imageCredit)&&<figcaption>{item.metadata.imageCaption} {item.metadata.imageCredit}</figcaption>}</figure>}{item.kind==='product'&&!item.metadata.imageId&&['onesa-ai-platform','onesa-ai-robot'].includes(item.slug)&&<ProductIllustration product={item.slug==='onesa-ai-platform'?'ai':'robot'} locale={p.locale} conceptNote/> }{!item.metadata.imageId&&item.kind==='research'&&<figure className="article-figure"><EditorialImage subject="research" locale={p.locale} wide/></figure>}<ContentProse body={item.body}/>{item.kind==='product'&&<div className="actions">{website&&<a className="button" href={website.href}>{website.label[p.locale]} ↗</a>}<a className="button secondary" href="https://docs.onesa.eu">Onesa Developer Docs ↗</a><Link className="text-link" href={`/${p.locale}/contact`}>{p.locale==='de'?'Kontakt':'Contact'} →</Link></div>}{item.kind==='job'&&<ApplicationForm locale={p.locale} jobId={item.id}/>}<p className="page-closing"><Link className="text-link" href={`/${p.locale}/${p.section}`}>← {sectionBack[p.section as keyof typeof kinds][p.locale]}</Link></p></main>;}
