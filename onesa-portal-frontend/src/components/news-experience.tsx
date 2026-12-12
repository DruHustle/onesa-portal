'use client';
import {useState} from 'react';
import s from './news-experience.module.css';

export const inception='onesa-joins-nvidia-inception';
const factory='smart-factories-in-germany';
const search='semantic-search-industrial-knowledge';
const lab = [
  ['Document search','Can a question in English find a German manual?','An engineer searches for “remote access”. The manual calls it “Fernzugriff”. We want to find the right passage and keep the revision number visible.','Compare the first three matches, response time and memory use.','semantic-search-industrial-knowledge','Explore the search results'],
  ['Factory monitoring','Is a quiet sensor still connected?','A compressor panel can display an old pressure value after a connection fails. Pairing each reading with its age helps the shift team decide what to check first.','Replay a lost connection and a real pressure change with the same starting value.','smart-factories-in-germany','Explore the compressor example'],
  ['Robotics','How quickly can an operator see a change?','A sensor update has to reach the operator before it can inform a decision. We want to measure that delay in simulation before testing on hardware.','Compare the time from a simulated update to the display under different computing loads.','../products/onesa-ai-robot','Explore Onesa Robot']
];
function Choices({options,active,set,label}:{options:string[];active:number;set:(i:number)=>void;label:string}){
  return <div role="group" aria-label={label} className={s.choices}>{options.map((name,i)=><button type="button" key={name} aria-pressed={active===i} onClick={()=>set(i)}>{name}</button>)}</div>;
}
function InceptionLab(){
  const [active,set]=useState(0);
  const [,title,body,measure,path,link]=lab[active];
  return <section className={s.panel} aria-label="Research plans">
    <div className={s.label}>Research plans</div>
    <Choices label="Choose a research area" options={lab.map(a=>a[0])} active={active} set={set}/>
    <div aria-live="polite"><h2>{title}</h2><p>{body}</p>
      <p className={s.note}><strong>Proposed test</strong> {measure}</p>
      <a href={path.startsWith('../')?'/en/'+path.slice(3):'/en/news/'+path}>{link} ↗</a>
    </div>
  </section>;
}

const examples=[
  ['Signal lost','7.0','Last sample at 09:42','The last value was 7.0 bar. Three minutes have passed without a new reading. The current pressure is unknown.'],
  ['Pressure falling','5.2','Updated at 09:45','New readings keep arriving. The measured pressure fell from 7.0 to 5.2 bar over three minutes. The trend alone cannot tell us why.'],
  ['Steady pressure','7.0','Updated at 09:45','The latest reading is 7.0 bar. The value looks identical to the signal-loss example, but this time the timestamp is current.']
];
function Compressor(){
  const [active,set]=useState(0);
  const [,value,time,interpretation]=examples[active];
  const readings=[7,7.1,7,6.9,7,7,...[[],[6.5,5.9,5.2],[7.1,6.9,7]][active]];
  const x=(i:number)=>40+50*i, y=(v:number)=>18+52*(7.5-v);
  const ink=active===0?'#ffc778':'#61e3da';
  return <section className={s.panel} aria-label="Simulated pressure history">
    <div className={s.label}>Compressor 01 / Simulated data</div>
    <h2>What happened at 09:42?</h2>
    <Choices label="Choose a simulated signal" options={examples.map(a=>a[0])} active={active} set={set}/>
    <div className={s.meter}>
      <div><strong>{value}</strong> bar<p>{time}</p></div>
      <svg viewBox="0 0 466 187" role="img" aria-label={interpretation}>
        {[5,6,7].map(v=><g key={v}><text x="7" y={y(v)+5}>{v}</text><path d={'M40 '+y(v)+'H440'} stroke="#3c5666"/></g>)}
        {[0,5,8].map(i=><text key={i} x={x(i)} y="178" textAnchor="middle">09:{37+i}</text>)}
        <path stroke="#9aaeba" strokeDasharray="4 5" d="M290 10V154"/>
        {active===0&&<text x="319" y="81" fill="#ffc778">No samples</text>}
        <polyline points={readings.map((v,i)=>x(i)+','+y(v)).join(' ')} fill="none" stroke={ink} strokeWidth="3.5"/>
        {readings.map((v,i)=><circle key={i} cx={x(i)} cy={y(v)} r="5" fill={ink} stroke="#0a2030" strokeWidth="2"/>)}
      </svg>
    </div>
    <p aria-live="polite" className={s.note}>{interpretation}</p>
  </section>;
}
const runs=[
  ['Keywords',12,'The keyword baseline ranked the intended passage first for one in four questions.'],
  ['256 dimensions',45,'The smaller semantic representation found 33 more first-place matches than the keyword baseline. Two of its three misses appeared in the next two results.'],
  ['1,024 dimensions',47,'The larger representation returned two additional first-place matches. The test used the same 48 questions.']
] as const;
function Benchmark(){
  const [active,set]=useState(1);
  const [,score,body]=runs[active];
  return <section className={s.panel} aria-label="Retrieval experiment">
    <div className={s.label}>Local benchmark / 48 synthetic questions</div>
    <h2>How often did the right passage rank first?</h2>
    <Choices label="Choose a retrieval method" options={runs.map(r=>r[0])} active={active} set={set}/>
    <div className={s.meter}>
      <div aria-live="polite"><strong>{score}</strong> / 48<p>{(100*score/48).toFixed(2)}% ranked first</p></div>
      <div className={s.dots} aria-hidden="true">{Array.from({length:48},(_,i)=><span key={i} data-hit={i<score}/>)}</div>
    </div>
    <p className={s.key}>Each square represents one question. Filled squares show correct first results, grouped by outcome.</p>
    <p className={s.note} aria-live="polite">{body}</p>
  </section>;
}
export function NewsCover({slug}:{slug:string}){
  if(slug===inception)return <img className={s.banner} src="/onesa-inception.png" alt="Onesa UG and the NVIDIA Inception Program" width={2048} height={682}/>;
  if(slug===factory)return <img className={s.photo} src="/images/industry-industrial-960.webp" alt="Industrial sensor and pipework illustrating a factory monitoring point"/>;
  if(slug===search)return <div className={s.query}><span>English query</span><b>Remote access</b><span>German manual</span><b lang="de">Fernzugriff</b></div>;
  return null;
}
export function NewsExperience({slug}:{slug:string}){
  if(slug===inception)return <InceptionLab/>;
  if(slug===factory)return <Compressor/>;
  if(slug===search)return <Benchmark/>;
  return null;
}
