'use client';
import {Fragment,useId,useState} from 'react';
import {factoryCopy,inceptionCopy,searchCopy,type StoryLocale} from '@/lib/news-stories';
import s from './news-story.module.css';

/* Interactive article figures. Every choice is a pressed-state button group, so the
 * figures work with a keyboard and screen reader, and the text below each one says
 * in words what the picture shows. */

function Choices({options,active,set,label}:{options:readonly string[];active:number;set:(i:number)=>void;label:string}) {
  return <div role="group" aria-label={label} className={s.choices}>
    {options.map((name,i)=><button type="button" key={name} aria-pressed={active===i} onClick={()=>set(i)}>{name}</button>)}
  </div>;
}
function PanelHead({label,title,id}:{label:string;title:string;id:string}) {
  return <><p className={s.label}>{label}</p><h2 id={id} className={s.panelTitle}>{title}</h2></>;
}

const history=[7,7.1,7,6.9,7,7];
const continuations=[[],[6.5,5.9,5.2],[7.1,6.9,7]] as const;
export function Compressor({locale}:{locale:StoryLocale}) {
  const t=factoryCopy[locale].compressor,id=useId();
  const [active,set]=useState(0);
  const scenario=t.scenarios[active],stale=active===0;
  const readings=[...history,...continuations[active]];
  const x=(i:number)=>48+49*i,y=(v:number)=>20+54*(7.5-v);
  return <section className={s.panel} aria-labelledby={id}>
    <PanelHead label={t.label} title={t.title} id={id}/>
    <Choices label={t.choose} options={t.scenarios.map(c=>c.name)} active={active} set={set}/>
    <div className={s.meter}>
      <div className={s.reading} data-stale={stale}>
        <span className={s.status} data-live={!stale}>{scenario.status}</span>
        <p className={s.value}><strong>{scenario.value}</strong> {t.unit}</p>
        <p className={s.time}>{scenario.time}</p>
      </div>
      <svg className={s.chart} viewBox="0 0 480 190" role="img" aria-label={scenario.note}>
        <defs><pattern id={id+'hatch'} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V8" stroke="#ffc778" strokeOpacity=".28" strokeWidth="3"/></pattern></defs>
        {[5,6,7].map(v=><g key={v}><text x="10" y={y(v)+5}>{v}</text><path d={`M44 ${y(v)}H460`} stroke="#2f4a5b"/></g>)}
        {[0,5,8].map(i=><text key={i} x={x(i)} y="182" textAnchor="middle">09:{37+i}</text>)}
        {stale&&<><rect x={x(5)} y="8" width={x(8)-x(5)+12} height="150" fill={`url(#${id}hatch)`} rx="6"/><text className={s.warnText} x={x(6.5)} y="88" textAnchor="middle">{t.noSamples}</text></>}
        <path stroke="#9aaeba" strokeDasharray="4 5" d={`M${x(5)} 8V158`}/>
        <polyline key={active} className={s.line} points={readings.map((v,i)=>x(i)+','+y(v)).join(' ')} fill="none" stroke={stale?'#ffc778':'#61e3da'} strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round"/>
        {readings.map((v,i)=><circle key={i} cx={x(i)} cy={y(v)} r="5" fill={stale?'#ffc778':'#61e3da'} stroke="#0a2030" strokeWidth="2"/>)}
      </svg>
    </div>
    <p aria-live="polite" className={s.note}>{scenario.note}</p>
  </section>;
}

export function ReadingAnatomy({locale}:{locale:StoryLocale}) {
  const t=factoryCopy[locale].anatomy,id=useId();
  const [active,set]=useState(0);
  return <section className={s.panel} aria-labelledby={id}>
    <PanelHead label={t.label} title={t.title} id={id}/>
    <p className={s.intro}>{t.intro}</p>
    <div className={s.anatomy}>
      <div className={s.device} data-active={active} aria-hidden="true">
        <div className={s.deviceTop}>
          <span className={s.part} data-part="0"><i>1</i>{t.equipment}</span>
          <span className={s.part} data-part="2"><i>3</i><b className={s.staleDot}/>{t.age}</span>
        </div>
        <p className={`${s.part} ${s.deviceValue}`} data-part="1"><i>2</i><strong>{locale==='de'?'7,0':'7.0'}</strong> bar</p>
        <div className={s.part} data-part="3"><i>4</i>
          <svg viewBox="0 0 300 64" className={s.spark}><path d="M4 30 L44 27 L84 31 L124 34 L164 30 L204 30" fill="none" stroke="#61e3da" strokeWidth="3" strokeLinecap="round"/><path d="M204 30 H296" stroke="#ffc778" strokeWidth="3" strokeDasharray="3 7" strokeLinecap="round"/></svg>
        </div>
      </div>
      <ol className={s.parts}>{t.parts.map((part,i)=><li key={part.name}>
        <button type="button" aria-pressed={active===i} onClick={()=>set(i)}><span className={s.num} aria-hidden="true">{i+1}</span>{part.name}</button>
      </li>)}</ol>
    </div>
    <p aria-live="polite" className={s.note}><strong>{t.parts[active].name}</strong> {t.parts[active].text}</p>
  </section>;
}

function Marked({text,marks,on}:{text:string;marks:readonly string[];on:boolean}) {
  if(!on)return <>{text.split(/(\s+)/).map((word,i)=>word.trim()?<span key={i} className={s.token}>{word}</span>:<Fragment key={i}>{word}</Fragment>)}</>;
  const pattern=new RegExp(`(${marks.join('|')})`);
  return <>{text.split(pattern).map((part,i)=>marks.includes(part)?<mark key={i}>{part}</mark>:<Fragment key={i}>{part}</Fragment>)}</>;
}
export function KeywordVsMeaning({locale}:{locale:StoryLocale}) {
  const t=searchCopy[locale].compare,id=useId();
  const [mode,set]=useState(0),semantic=mode===1;
  return <section className={s.panel} aria-labelledby={id}>
    <PanelHead label={t.label} title={t.title} id={id}/>
    <Choices label={t.choose} options={t.modes} active={mode} set={set}/>
    <div className={s.match} data-semantic={semantic}>
      <div className={s.bubble}><p className={s.bubbleLabel}>{t.queryLabel}</p><p lang="en"><Marked text={t.query} marks={['remote access']} on={semantic}/></p></div>
      <div className={s.bridge} aria-hidden="true"><span>{semantic?'≈':'≠'}</span></div>
      <div className={s.bubble}><p className={s.bubbleLabel}>{t.passageLabel}</p><p lang="de"><Marked text={t.passage} marks={['Fernzugriff','Fernwartungszugang']} on={semantic}/></p></div>
    </div>
    <p className={s.result} data-ok={semantic} aria-live="polite">{t.results[mode]}</p>
    <p className={s.note}>{t.explain[mode]}</p>
    <p className={s.key}>{t.footnote}</p>
  </section>;
}

export function Benchmark({locale}:{locale:StoryLocale}) {
  const t=searchCopy[locale].benchmark,id=useId();
  const [active,set]=useState(1);
  const run=t.runs[active];
  const percent=new Intl.NumberFormat(locale==='de'?'de-DE':'en-GB',{style:'percent',maximumFractionDigits:2}).format(run.score/48);
  return <section className={s.panel} aria-labelledby={id}>
    <PanelHead label={t.label} title={t.title} id={id}/>
    <Choices label={t.choose} options={t.runs.map(r=>r.name)} active={active} set={set}/>
    <div className={s.meter}>
      <div className={s.reading} aria-live="polite"><p className={s.value}><strong>{run.score}</strong> / 48</p><p className={s.time}>{percent} {t.firstSuffix}</p></div>
      <div className={s.dots} aria-hidden="true">{Array.from({length:48},(_,i)=><span key={i} style={{'--i':i} as React.CSSProperties} data-hit={i<run.score}/>)}</div>
    </div>
    <p className={s.key}>{t.key}</p>
    <p className={s.note} aria-live="polite">{run.text}{active===1&&<> {t.misses}</>}</p>
  </section>;
}

const labIcons=[
  <path key="a" d="M5 3h9l5 5v13H5zM14 3v5h5M9 13h6M9 17h4"/>,
  <path key="b" d="M3 12h4l2-5 4 10 2-5h6"/>,
  <path key="c" d="M8 4h8v6H8zM12 10v4M6 14h12v6H6zM9 17h.01M15 17h.01"/>,
];
export function InceptionLab({locale}:{locale:StoryLocale}) {
  const t=inceptionCopy[locale].lab,id=useId();
  const [active,set]=useState(0);
  const area=t.areas[active];
  return <section className={s.panel} aria-labelledby={id}>
    <p className={s.label}>{t.label}</p>
    <div role="group" aria-label={t.choose} className={`${s.choices} ${s.iconChoices}`}>
      {t.areas.map((a,i)=><button type="button" key={a.name} aria-pressed={active===i} onClick={()=>set(i)}>
        <svg viewBox="0 0 24 24" aria-hidden="true">{labIcons[i]}</svg>{a.name}
      </button>)}
    </div>
    <div aria-live="polite">
      <h2 id={id} className={s.panelTitle}>{area.title}</h2>
      <p className={s.body}>{area.text}</p>
      <p className={s.note}><strong>{t.proposed}</strong> {area.test}</p>
      <a className={s.panelLink} href={area.href}>{area.link} →</a>
    </div>
  </section>;
}

export function ShareLinks({url,title,copy,copied,share,label}:{url:string;title:string;copy:string;copied:string;share:string;label:string}) {
  const [done,setDone]=useState(false);
  async function copyLink() {
    try { await navigator.clipboard.writeText(url); setDone(true); setTimeout(()=>setDone(false),2500); } catch { setDone(false); }
  }
  return <div className={s.share} role="group" aria-label={label}>
    <button type="button" onClick={copyLink}>{done?copied:copy}</button>
    <a href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`} rel="noopener noreferrer" target="_blank" title={title}>{share} ↗</a>
    <span className={s.visuallyHidden} aria-live="polite">{done?copied:''}</span>
  </div>;
}
