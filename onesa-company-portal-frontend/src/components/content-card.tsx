import {ArticleThumb} from './news-story';
import {readingMinutes} from '@/lib/news-stories';
import {ResponsiveLink as Link} from '@/components/responsive-link';
import {publicContentPath} from '@/lib/public-content-url.mjs';
import {PublicDocumentImage} from './public-document-image';
import styles from './content-card.module.css';
import {publicDate} from '@/lib/public-date';
import {contentEyebrow} from '@/lib/content-display';
import type {operations} from '@/lib/api/generated/schema';
type Item=operations['listPublishedContent']['responses'][200]['content']['application/json']['items'][number];
export function ContentCard({item,locale}:{item:Item;locale:string}) {
  const href=publicContentPath(item);if(!href)return null;
  const minutes=readingMinutes(item.body);
  return <article className={`content-card ${styles.card}${item.metadata.featured?' featured-story':''}${item.metadata.featured&&(item.metadata.imageId||item.kind==='article')?` ${styles.featured}`:''}`}>
    {item.kind==='article'?<ArticleThumb item={{slug:item.slug,imageId:item.metadata.imageId,imageAlt:item.metadata.imageAlt,title:item.title}} locale={locale==='de'?'de':'en'}/>
      :item.metadata.imageId&&<PublicDocumentImage id={item.metadata.imageId} alt={item.metadata.imageAlt||item.title}/>}
    <div className={styles.copy}>
    <p className="eyebrow">{contentEyebrow(item.kind,item.metadata.category,locale)}</p>
    <h2><Link href={href}>{item.title}</Link></h2><p>{item.summary}</p>
    {item.kind==='article'&&<p className="article-meta">{item.metadata.author||'Onesa'} · {locale==='de'?'Aktualisiert':'Updated'} <time dateTime={item.updated_at}>{publicDate(item.updated_at,locale)}</time> · {minutes} {locale==='de'?'Min. Lesezeit':'min read'}</p>}
    <Link className="text-link" href={href}>{locale==='de'?'Weiterlesen':'Read more'} <span aria-hidden="true">→</span></Link>
    </div>
  </article>;
}
