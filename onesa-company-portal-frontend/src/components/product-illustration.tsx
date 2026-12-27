/* Original generated Onesa concept visuals; no operator, device or user data.
 * Source provenance and responsive asset hashes: public/brand/sources.json. */
function AIEngineIllustration({locale}:{locale:string}){
 const de=locale==='de';
 return <figure className="product-illustration ai-engine-illustration">
  <div className="ai-engine-art">
   <picture>
    <source media="(max-width: 640px)" srcSet="/images/ai-platform-concept-640.webp"/>
    <img src="/images/ai-platform-concept-1280.webp" width="1280" height="853" loading="lazy" decoding="async"
     alt={de?'Eine Roboterhand interagiert mit einer blauen KI-Oberfläche.':'A robotic hand interacting with a blue AI interface.'}/>
   </picture>
  </div>
  <figcaption>{de?'Intelligenz für das, was kommt.':'Intelligence for what’s next.'}</figcaption>
 </figure>;
}

function RobotConceptIllustration({locale,conceptNote}:{locale:string;conceptNote:boolean}) {
 const de=locale==='de';
 return <figure className="product-illustration robot-concept-illustration">
  <div className="robot-concept-art">
   <picture>
    <source media="(max-width: 640px)" srcSet="/images/robot-inspection-640.webp"/>
    <img src="/images/robot-inspection-1280.webp" width="1280" height="853" loading="lazy" decoding="async"
     alt={de?'Konzeptillustration eines zweibeinigen Roboters, der in einem Pumpenraum ein Manometer prüft.':'Concept artwork of a two-legged robot checking a pressure gauge in a pump room.'}/>
   </picture>
   <div className="robot-concept-message"><p>ONESA ROBOT</p><strong>{de?'Intelligenz trifft Interaktion.':'Intelligence meets interaction.'}</strong></div>
  </div>
  <figcaption><span>{de?'Robotik · Physische KI · Mensch-Maschine-Interaktion':'Robotics · Physical AI · Human–machine interaction'}</span>{conceptNote&&(de?'KI-generierte Konzeptvisualisierung · kein realer Prototyp':'AI-generated concept visualization · not a real prototype')}</figcaption>
 </figure>;
}

/* conceptNote: the robot's own page says that the picture is no photograph. Overviews stay without it. */
export function ProductIllustration({product,locale,conceptNote=false}:{product:'ai'|'robot';locale:string;conceptNote?:boolean}){
 return product==='ai'?<AIEngineIllustration locale={locale}/>:<RobotConceptIllustration locale={locale} conceptNote={conceptNote}/>;
}
