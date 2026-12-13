import {Fragment} from "react";
import {inlineSegments,slotPlacement} from "@/lib/content-display";
/* Text-only Markdown subset: CMS text is never executed or inserted as HTML. */
function Inline({text}:{text:string}) {
  return <>{inlineSegments(text).map((segment,i)=>segment.href
    ?<a key={i} href={segment.href} {...segment.external?{rel:'noopener noreferrer'}:{}}>{segment.text}{segment.external?<span aria-hidden="true"> ↗</span>:null}</a>
    :<Fragment key={i}>{segment.text}</Fragment>)}</>;
}
function Block({block}:{block:string}) {
  if(block.startsWith('### '))return <h3>{block.slice(4)}</h3>;
  if(block.startsWith('## '))return <h2>{block.slice(3)}</h2>;
  if(block.startsWith('```'))return <pre><code>{block.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '')}</code></pre>;
  const lines=block.split('\n');
  if(lines.every(line=>/^[-*] /.test(line)))return <ul>{lines.map((line,i)=><li key={i}><Inline text={line.slice(2)}/></li>)}</ul>;
  return <p><Inline text={block}/></p>;
}
/** Renders CMS body text; `slots` places figures after the block with the same index. */
export function ContentProse({body,slots,className='prose',slotClassName}:{body:string;slots?:Record<number,React.ReactNode>;className?:string;slotClassName?:string}) {
  const blocks=body.split(/\n\s*\n/).filter(block=>block.trim());
  const placement=slotPlacement(blocks.length,Object.keys(slots||{}).map(Number));
  return <div className={className}>{blocks.map((block,index)=><Fragment key={index}>
    <Block block={block}/>
    {placement.get(index)?.map(key=><div key={'slot'+key} className={slotClassName}>{slots?.[key]}</div>)}
  </Fragment>)}</div>;
}
