import {Fragment} from "react";
import {inlineSegments} from "@/lib/content-display";
/* Text-only Markdown subset: CMS text is never executed or inserted as HTML. */
function Inline({text}:{text:string}) {
  return <>{inlineSegments(text).map((segment,i)=>segment.href
    ?<a key={i} href={segment.href} {...segment.external?{rel:'noopener noreferrer'}:{}}>{segment.text}{segment.external?<span aria-hidden="true"> ↗</span>:null}</a>
    :<Fragment key={i}>{segment.text}</Fragment>)}</>;
}
export function ContentProse({body,afterIntro}:{body:string;afterIntro?:React.ReactNode}) {
  return <div className="prose">{body.split(/\n\s*\n/).map((block,index)=>{
    if(block.startsWith('### '))return <h3 key={index}>{block.slice(4)}</h3>;
    if(block.startsWith('## '))return <h2 key={index}>{block.slice(3)}</h2>;
    if(block.startsWith('```'))return <pre key={index}><code>{block.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '')}</code></pre>;
    const lines=block.split('\n');
    if(lines.every(line=>/^[-*] /.test(line)))return <ul key={index}>{lines.map((line,i)=><li key={i}><Inline text={line.slice(2)}/></li>)}</ul>;
    return <Fragment key={index}><p><Inline text={block}/></p>{index===0?afterIntro:null}</Fragment>;
  })}</div>;
}
