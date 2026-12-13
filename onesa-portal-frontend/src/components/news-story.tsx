import type {ReactNode} from 'react';
import {factoryCopy,factorySlug,inceptionCopy,inceptionImageId,inceptionSlug,searchCopy,searchSlug,storyImages,type Fact,type ImageAsset,type StoryLocale} from '@/lib/news-stories';
import {Benchmark,Compressor,InceptionLab,KeywordVsMeaning,ReadingAnatomy} from './news-experience';
import {PublicDocumentImage} from './public-document-image';
import {EditorialImage} from './editorial-image';
import s from './news-story.module.css';

/* Static article figures and the slot plan for each visual story. Server-rendered:
 * only the interactive figures imported above ship JavaScript. */

type Story = {facts: Fact[]; slots: Record<number, ReactNode>};
type ArticleImage = {slug: string; imageId?: string; imageAlt?: string; title: string; category?: string};

export function StoryImage({image,alt,sizes,className,eager=false}:{image:ImageAsset;alt:string;sizes:string;className?:string;eager?:boolean}) {
  const {base,widths,width,height}=image;
  return <img className={className} src={`${base}-${widths[widths.length-1]}.webp`} srcSet={widths.map(w=>`${base}-${w}.webp ${w}w`).join(', ')}
    sizes={sizes} width={width} height={height} alt={alt} loading={eager?'eager':'lazy'} decoding="async" fetchPriority={eager?'high':undefined}
    data-fit={image.fit||'cover'}/>;
}

/* An illustration of passages arranged by meaning. Positions are percentages, so the
 * labels stay legible at every width; the dots are decorative. */
function seeded(seed:number){let value=seed;return()=>((value=(value*16807)%2147483647)-1)/2147483646;}
const random=seeded(20261010);
const dots=Array.from({length:46},()=>[6+random()*88,8+random()*84,random()] as const);
const clusters=[[30,44],[46,60],[78,24],[74,76]] as const;
const clusterDots=clusters.flatMap(([cx,cy],c)=>Array.from({length:c<2?5:6},()=>[cx+(random()-.5)*14,cy+(random()-.5)*18,c] as const));
export function MeaningMap({locale,compact=false,label}:{locale:StoryLocale;compact?:boolean;label?:string}) {
  const t=searchCopy[locale].cover;
  return <div className={`${s.map} ${compact?s.mapCompact:''}`} role="img" aria-label={label??t.alt}>
    <svg className={s.mapLines} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      {[20,40,60,80].map(v=><g key={v}><path d={`M${v} 0V100`}/><path d={`M0 ${v}H100`}/></g>)}
      <line className={s.mapLink} x1={clusters[0][0]} y1={clusters[0][1]} x2={clusters[1][0]} y2={clusters[1][1]}/>
    </svg>
    {dots.map(([x,y,o],i)=><span key={i} className={s.dot} style={{left:x+'%',top:y+'%',opacity:.18+o*.35}}/>)}
    {clusterDots.map(([x,y,c],i)=><span key={'c'+i} className={s.dot} data-near={c<2} style={{left:x+'%',top:y+'%'}}/>)}
    <span className={s.chip} data-kind="query" lang="en" style={{left:clusters[0][0]+'%',top:clusters[0][1]+'%'}}>{t.query}</span>
    <span className={s.chip} data-kind="passage" lang="de" style={{left:clusters[1][0]+'%',top:clusters[1][1]+'%'}}>{t.passage}</span>
    {!compact&&<>
      <span className={s.nearLabel} style={{left:(clusters[0][0]+clusters[1][0])/2+'%',top:(clusters[0][1]+clusters[1][1])/2+'%'}}>{t.near}</span>
      <span className={s.chip} data-kind="far" lang="en" style={{left:clusters[2][0]+'%',top:clusters[2][1]+'%'}}>{t.far[0]}</span>
      <span className={s.chip} data-kind="far" lang="de" style={{left:clusters[3][0]+'%',top:clusters[3][1]+'%'}}>{t.far[1]}</span>
    </>}
  </div>;
}

const coverSizes='(max-width: 760px) calc(100vw - 40px), 1056px';
/** The cover of an article page. Stories use their local, optimized imagery; other articles use their CMS image or an editorial illustration. */
export function ArticleCover({item,locale,caption}:{item:ArticleImage;locale:StoryLocale;caption:string}) {
  let media:ReactNode,text='';
  if(item.slug===factorySlug){media=<StoryImage image={storyImages.industrial} alt={factoryCopy[locale].cover.alt} sizes={coverSizes} eager/>;text=factoryCopy[locale].cover.caption;}
  else if(item.slug===searchSlug){media=<MeaningMap locale={locale}/>;text=searchCopy[locale].cover.caption;}
  else if(item.slug===inceptionSlug&&(!item.imageId||item.imageId===inceptionImageId))media=<StoryImage image={storyImages.inception} alt={item.imageAlt||inceptionCopy[locale].cover.alt} sizes={coverSizes} eager/>;
  else if(item.imageId)media=<PublicDocumentImage id={item.imageId} alt={item.imageAlt||item.title}/>;
  else {media=<EditorialImage subject={item.slug==='onesa-web-summit-2026'?'travel':'research'} locale={locale} wide/>;text=caption;}
  return <figure className={s.cover}>{media}{text&&<figcaption>{text}</figcaption>}</figure>;
}

/** The image on news cards and related-article links. */
export function ArticleThumb({item,locale}:{item:ArticleImage;locale:StoryLocale}) {
  const sizes='(max-width: 760px) calc(100vw - 48px), 420px';
  if(item.slug===factorySlug)return <div className={s.thumb}><StoryImage image={storyImages.industrial} alt={factoryCopy[locale].cover.alt} sizes={sizes}/></div>;
  if(item.slug===searchSlug)return <div className={s.thumb}><MeaningMap locale={locale} compact/></div>;
  if(item.slug===inceptionSlug&&(!item.imageId||item.imageId===inceptionImageId))return <div className={s.thumb}><StoryImage image={storyImages.inception} alt={item.imageAlt||inceptionCopy[locale].cover.alt} sizes={sizes}/></div>;
  if(item.imageId)return <div className={s.thumb}><PublicDocumentImage id={item.imageId} alt={item.imageAlt||item.title}/></div>;
  return <div className={s.thumb}><EditorialImage subject={item.slug==='onesa-web-summit-2026'?'travel':'research'} locale={locale}/></div>;
}

const Check=()=><svg viewBox="0 0 24 24" aria-hidden="true" className={s.icon}><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>;
const Cross=()=><svg viewBox="0 0 24 24" aria-hidden="true" className={s.icon}><path d="M6 6l12 12M18 6L6 18"/></svg>;
const Shield=()=><svg viewBox="0 0 24 24" aria-hidden="true" className={s.icon}><path d="M12 3l7 3v6c0 4.2-2.9 7.4-7 9-4.1-1.6-7-4.8-7-9V6z"/><path d="M9 12l2 2 4-4"/></svg>;
const Eye=()=><svg viewBox="0 0 24 24" aria-hidden="true" className={s.icon}><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>;
const measureIcons={
  speed:<path d="M4 16a8 8 0 1 1 16 0M12 16l4-5M4 20h16"/>,
  memory:<path d="M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4"/>,
  rank:<path d="M4 6h3M4 12h3M4 18h3M10 6h10M10 12h7M10 18h4"/>,
};

function CardHead({label,title}:{label:string;title:string}) {
  return <><p className={s.cardLabel}>{label}</p><h2 className={s.cardTitle}>{title}</h2></>;
}

function Flow({locale}:{locale:StoryLocale}) {
  const t=factoryCopy[locale].flow;
  const Step=({i}:{i:number})=><li><span className={s.stepNum} aria-hidden="true">{i+1}</span><strong>{t.steps[i].title}</strong><span>{t.steps[i].text}</span></li>;
  return <section className={s.card}>
    <CardHead label={t.label} title={t.title}/>
    <div className={s.flow}>
      <div className={s.flowGroup}><p>{t.groups[0]}</p><ol><Step i={0}/></ol></div>
      <span className={s.flowArrow} aria-hidden="true">→</span>
      <div className={`${s.flowGroup} ${s.proposed}`}><p>{t.groups[1]}</p><ol start={2}>{[1,2,3].map(i=><Step key={i} i={i}/>)}</ol></div>
    </div>
    <p className={s.guard}><Shield/>{t.guard}</p>
  </section>;
}

function Pilot({locale}:{locale:StoryLocale}) {
  const t=factoryCopy[locale].pilot;
  const lines=['M6 34 L40 32 L74 35 L108 33','M6 18 L40 20 L74 30 L108 46'];
  return <section className={s.card}>
    <CardHead label={t.label} title={t.title}/>
    <div className={s.scenarios}>{t.scenarios.map((c,i)=><article key={c.tag} className={s.scenario} data-stale={i===0}>
      <svg viewBox="0 0 160 56" aria-hidden="true"><path d={lines[i]} className={s.scenarioLine}/>{i===0&&<path d="M108 33 H154" className={s.scenarioGap}/>}</svg>
      <p className={s.cardLabel}>{c.tag}</p><h3>{c.title}</h3><p>{c.text}</p>
    </article>)}</div>
    <h3 className={s.subTitle}>{t.questionsTitle}</h3>
    <ul className={s.checks}>{t.questions.map(q=><li key={q}><Check/>{q}</li>)}</ul>
    <a className={s.cta} href={`/${locale}/contact`}>{t.cta} →</a>
  </section>;
}

function Tiles({label,title,tiles,note}:{label:string;title:string;tiles:Fact[];note:string}) {
  return <section className={s.card}>
    <CardHead label={label} title={title}/>
    <dl className={s.tiles}>{tiles.map(tile=><div key={tile.label}><dt>{tile.label}</dt><dd>{tile.value}</dd></div>)}</dl>
    <p className={s.cardNote}>{note}</p>
  </section>;
}

function Limits({locale}:{locale:StoryLocale}) {
  const t=searchCopy[locale].limits;
  return <section className={s.card}>
    <CardHead label={t.label} title={t.title}/>
    <div className={s.split}>
      <div className={s.yes}><p><Check/><strong>{t.measures}</strong></p><p>{t.measuresText}</p></div>
      <div className={s.no}><p><Cross/><strong>{t.excludes}</strong></p><p>{t.excludesText}</p></div>
    </div>
    <h3 className={s.subTitle}>{t.nextTitle}</h3>
    <ul className={s.checks}>{t.next.map(item=><li key={item}><Check/>{item}</li>)}</ul>
    <p className={s.guard}><Eye/>{t.source}</p>
  </section>;
}

function Measures({locale}:{locale:StoryLocale}) {
  const t=inceptionCopy[locale].measures;
  return <section className={s.card}>
    <CardHead label={t.label} title={t.title}/>
    <ul className={s.measures}>{t.items.map(item=><li key={item.title}>
      <svg viewBox="0 0 24 24" aria-hidden="true" className={s.measureIcon}>{measureIcons[item.icon]}</svg>
      <strong>{item.title}</strong><span>{item.text}</span>
    </li>)}</ul>
  </section>;
}

function RoboticsPath({locale}:{locale:StoryLocale}) {
  const t=inceptionCopy[locale].path;
  return <section className={`${s.card} ${s.pathCard}`}>
    <figure className={s.pathImage}><StoryImage image={storyImages.robot} alt={t.imageAlt} sizes="(max-width: 760px) calc(100vw - 40px), 480px"/><figcaption>{t.caption}</figcaption></figure>
    <div>
      <CardHead label={t.label} title={t.title}/>
      <ul className={s.constraints}>{t.constraints.map(c=><li key={c}>{c}</li>)}</ul>
      <ol className={s.timeline}>{t.steps.map(step=><li key={step.title} data-state={step.state}>
        <span className={s.state}>{t.status[step.state]}</span><strong>{step.title}</strong><span>{step.text}</span>
      </li>)}</ol>
    </div>
  </section>;
}

function Membership({locale}:{locale:StoryLocale}) {
  const t=inceptionCopy[locale].membership;
  return <section className={s.card} aria-label={t.label}>
    <p className={s.cardLabel}>{t.label}</p>
    <div className={s.split}>{t.columns.map((column,i)=><div key={column.title} className={i?s.yes:s.neutral}>
      <h3>{column.title}</h3><ul className={s.checks}>{column.items.map(item=><li key={item}><Check/>{item}</li>)}</ul>
    </div>)}</div>
  </section>;
}

/** The facts, cover and figures woven into a story, keyed by the paragraph they follow. */
export function visualStory(slug:string,locale:StoryLocale):Story|null {
  if(slug===factorySlug){const t=factoryCopy[locale];return {facts:t.facts,slots:{
    0:<Compressor locale={locale}/>,1:<ReadingAnatomy locale={locale}/>,2:<Flow locale={locale}/>,3:<Pilot locale={locale}/>}};}
  if(slug===searchSlug){const t=searchCopy[locale];return {facts:t.facts,slots:{
    0:<KeywordVsMeaning locale={locale}/>,1:<Tiles {...t.setup}/>,2:<Benchmark locale={locale}/>,3:<Limits locale={locale}/>}};}
  if(slug===inceptionSlug){const t=inceptionCopy[locale];return {facts:t.facts,slots:{
    0:<InceptionLab locale={locale}/>,1:<Measures locale={locale}/>,2:<RoboticsPath locale={locale}/>,3:<Membership locale={locale}/>}};}
  return null;
}
