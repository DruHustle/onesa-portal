import {DroneImage} from './drone-image';
import type {Locale} from '@/config/copy';
import {products} from '@/config/products';
import {ResponsiveLink as Link} from './responsive-link';
import styles from './home-products.module.css';

export function HomePlatform({locale}:{locale:Locale}) {
 const de=locale==='de';
 return <section id="products" className={`section band ${styles.platform}`} aria-labelledby="home-products-title">
  <div><p className="eyebrow">{de?'KI-SOFTWARE':'AI SOFTWARE'}</p><h2 id="home-products-title">Onesa AI Platform</h2><p className={styles.intro}>{de?'Chat, Knowledge, Agents und Travel – dazu Industrial AI als isolierte synthetische Demonstration.':'Chat, Knowledge, Agents and Travel, plus Industrial AI as an isolated synthetic demonstration.'}</p><nav className={styles.tracks} aria-label={de?'Bereiche der AI Platform':'AI Platform tracks'}><Link href={`/${locale}/products#platform-applications`}>{de?'Anwendungen':'Applications'} <span aria-hidden="true">→</span></Link><Link href={`/${locale}/products#industrial-ai`}>Industrial AI <span aria-hidden="true">→</span></Link></nav><Link className="text-link" href={`/${locale}/products#product-ai`}>{de?'Plattform entdecken':'Explore the platform'}<span aria-hidden="true">→</span></Link></div>
  <figure className={`${styles.platformDetail} ${styles.previewImage}`}><picture><source media="(max-width:640px)" srcSet="/images/ai-platform-concept-640.webp"/><img src="/images/ai-platform-concept-1280.webp" width="1280" height="853" loading="lazy" decoding="async" alt={products[locale][0].imageAlt}/></picture></figure>
 </section>;
}

export function HomeRobot({locale}:{locale:Locale}) {
 const de=locale==='de',robot=products[locale][1];
 return <section className={`section ${styles.robot}`} aria-labelledby="home-robot-title">
  <div className={styles.robotImage}><picture><source media="(max-width:640px)" srcSet="/images/robot-concept-640.webp"/><img src="/images/robot-concept-1280.webp" width="1280" height="853" loading="lazy" decoding="async" alt={robot.imageAlt}/></picture></div>
  <div className={styles.robotCopy}><p className="eyebrow">{de?'ROBOTIK · PHYSISCHE KI':'ROBOTICS · PHYSICAL AI'}</p><h2 id="home-robot-title">Onesa Robot</h2><p>{de?'Der öffentliche Operator-Arbeitsbereich bietet derzeit einen geschützten Simulator mit einem Gelenk.':'The public operator workspace currently offers a protected one-joint simulator.'}</p><p className="status-note">{de?'Die überwachte synthetische Inspektion der Pumpe P-101 ist der nächste Entwicklungskandidat und benötigt eine eigene Freigabe. Wahrnehmung, Roboterhardware und physische Steuerung benötigen eine eigene Integration und Qualifikation.':'Supervised synthetic Pump P-101 inspection is the next development candidate and awaits separate release verification. Perception, robot hardware and physical control require their own integration and qualification.'}</p><Link className="text-link" href={`/${locale}/products#product-robot`}>{de?'Robotik entdecken':'Explore robotics'}<span aria-hidden="true">→</span></Link></div>
 </section>;
}

export function HomeDrone({locale}:{locale:Locale}) {
 const de=locale==='de';
 return <section id="product-drone" className={`section band ${styles.platform}`} aria-labelledby="home-drone-title">
  <div><p className="eyebrow">{de?'PHYSISCHE KI · LIEFERDROHNEN':'PHYSICAL AI · DELIVERY DRONES'}</p><h2 id="home-drone-title">Onesa Drone</h2><p className={styles.intro}>{de?'Luftlogistik neu denken: Planung, Flotte und Simulation in einem Ablauf. In Entwicklung, ausschließlich als Simulation.':'Rethink aerial logistics: planning, fleet and simulation in one flow. In development, as simulation only.'}</p><Link className="text-link" href={`/${locale}/products/onesa-drone`}>{de?'Onesa Drone entdecken':'Explore Onesa Drone'}<span aria-hidden="true">→</span></Link></div>
  <figure className={styles.previewImage}><DroneImage locale={locale}/><figcaption>{de?'KI-generierte Konzeptvisualisierung.':'AI-generated concept visualization.'}</figcaption></figure>
 </section>;
}
