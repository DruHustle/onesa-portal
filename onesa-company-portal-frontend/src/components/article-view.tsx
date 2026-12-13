import {Suspense} from 'react';
import type {Locale} from '@/config/copy';
import type {operations} from '@/lib/api/generated/schema';
import {publicServerApi} from '@/lib/api/server';
import {contentEyebrow} from '@/lib/content-display';
import {articleUi,readingMinutes} from '@/lib/news-stories';
import {publicDate} from '@/lib/public-date';
import {ContentProse} from './content-prose';
import {ShareLinks} from './news-experience';
import {ArticleCover,ArticleThumb,visualStory} from './news-story';
import {ResponsiveLink as Link} from './responsive-link';
import a from './article.module.css';

type Article=operations['getPublishedContent']['responses'][200]['content']['application/json'];

/** A news article: headline, cover, key facts, then the body with its figures woven between paragraphs. */
export function ArticleView({item,locale,url,structuredData}:{item:Article;locale:Locale;url:string;structuredData:string}) {
  const ui=articleUi[locale],story=visualStory(item.slug,locale);
  const category=contentEyebrow(item.kind,item.metadata.category,locale);
  const image={slug:item.slug,imageId:item.metadata.imageId,imageAlt:item.metadata.imageAlt,title:item.title};
  const caption=[item.metadata.imageCaption,item.metadata.imageCredit].filter(Boolean).join(' ');
  return <main id="main" className={a.article}>
    <script type="application/ld+json" dangerouslySetInnerHTML={{__html:structuredData}}/>
    <div className={a.progress} aria-hidden="true"/>
    <header className={a.hero}>
      <p className={a.kicker}><Link href={`/${locale}/news`}>{locale==='de'?'Neuigkeiten':'News'}</Link><span aria-hidden="true">/</span><span>{category}</span></p>
      <h1>{item.title}</h1>
      <p className={a.dek}>{item.summary}</p>
      <p className={a.byline}><strong>{item.metadata.author||'Onesa'}</strong><span>{ui.updated} <time dateTime={item.updated_at}>{publicDate(item.updated_at,locale)}</time> · {readingMinutes(item.body)} {ui.minRead}</span></p>
    </header>
    <div className={a.cover}><ArticleCover item={image} locale={locale} caption={caption}/></div>
    {story&&<section className={a.facts} aria-label={ui.glance}>
      <ul>{story.facts.map(fact=><li key={fact.value}><strong>{fact.value}</strong><span>{fact.label}</span></li>)}</ul>
    </section>}
    <ContentProse body={item.body} slots={story?.slots} className={a.prose} slotClassName={a.figure}/>
    <div className={a.end}>
      <ShareLinks url={url} title={item.title} copy={ui.copy} copied={ui.copied} share={ui.share} label={ui.shareLabel}/>
      <Link className={a.back} href={`/${locale}/news`}>← {ui.allNews}</Link>
    </div>
    <Suspense fallback={null}><KeepReading locale={locale} id={item.id} title={ui.keepReading} minRead={ui.minRead}/></Suspense>
  </main>;
}

async function KeepReading({locale,id,title,minRead}:{locale:Locale;id:string;title:string;minRead:string}) {
  const result=await publicServerApi().GET('/api/v1/public/content',{params:{query:{locale,kind:'article',limit:4}}}).catch(()=>null);
  const items=result?.data?.items.filter(item=>item.id!==id).slice(0,3)||[];
  if(!items.length)return null;
  return <section className={a.related} aria-labelledby="keep-reading">
    <h2 id="keep-reading">{title}</h2>
    <ul>{items.map(item=><li key={item.id}>
      <Link href={`/${locale}/news/${encodeURIComponent(item.slug)}`}>
        <ArticleThumb item={{slug:item.slug,imageId:item.metadata.imageId,imageAlt:item.metadata.imageAlt,title:item.title}} locale={locale}/>
        <span className={a.relatedCategory}>{contentEyebrow(item.kind,item.metadata.category,locale)}</span>
        <strong>{item.title}</strong>
        <span className={a.relatedMeta}>{readingMinutes(item.body)} {minRead}</span>
      </Link>
    </li>)}</ul>
  </section>;
}
