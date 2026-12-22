import type {Locale} from '@/config/copy';
import {industryProducts, productDirectory} from '@/config/portfolio';
import {EditorialImage} from './editorial-image';
import styles from './industry-products.module.css';

export function ProductDirectory({locale}: {locale: Locale}) {
  const de = locale === 'de';
  return <nav className={styles.directory} aria-label={de ? 'Alle Produkte' : 'All products'}>
    <ul>{productDirectory.map(product => <li key={product.id}>
      <a href={product.target}>
        <strong>{product.name}</strong>
        <span>{product.field[locale]}</span>
        <span className={styles.arrow} aria-hidden="true">↓</span>
      </a>
    </li>)}</ul>
  </nav>;
}

/** Industry products that have their own websites. Home and Products share the same cards. */
export function IndustryProducts({locale, preview = false}: {locale: Locale; preview?: boolean}) {
  const de = locale === 'de', id = preview ? 'industry-products-preview' : 'industry-products';
  return <section id={id} className={preview ? 'section band' : styles.block} aria-labelledby={`${id}-title`}>
    <div className="section-head">
      <p className="eyebrow">{de ? 'BRANCHENLÖSUNGEN' : 'BUILT FOR INDUSTRIES'}</p>
      <h2 id={`${id}-title`}>{de ? 'Für Fabrik, Lieferkette und Feld.' : 'For the factory, the supply chain and the field.'}</h2>
    </div>
    <ul className={styles.cards}>{industryProducts.map(product =>
      <li key={product.id} id={preview ? undefined : `product-${product.id}`} className={styles.card}>
        <EditorialImage subject={product.image} locale={locale}/>
        <div className={styles.copy}>
          <p className="eyebrow">{product.field[locale]}</p>
          <h3>{product.name}</h3>
          <p>{product.summary[locale]}</p>
          <a className="text-link" href={product.href} aria-label={de ? `${product.name}: Website öffnen` : `${product.name}: visit website`}>
            {de ? 'Website öffnen' : 'Visit website'} <span aria-hidden="true">↗</span>
          </a>
        </div>
      </li>)}</ul>
  </section>;
}
