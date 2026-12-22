const products = new Map([
  ['onesa-factory', 'factory'], ['onesa-farmer', 'farmer'],
  ['onesa-logistics','logistics'], ['onesa-mobile','mobile'],
  ['pasofi','pasofi.mobile'], ['onesa-ai-robot','robot'],
  ['onesa-ai-platform','platform'], ['onesa-drone','drone'],
]);

/** Only trusted public application hosts may be linked from product records.
 * @param {string} slug */
export function productLink(slug) {
  const host = products.get(slug);
  return host ? 'https://'+host+'.onesa.eu/' : null;
}

/** @param {{kind:string,title:string,summary:string,slug:string,updated_at:string}} item
 * @param {string} url @param {string} locale */
export function structuredContent(item,url,locale) {
  const organization = {'@type':'Organization',name:'Onesa UG',url:'https://onesa.eu/'};
  const app = item.kind==='product' && productLink(item.slug);
  const schema = {
    '@context':'https://schema.org', url, description:item.summary, inLanguage:locale,
    publisher:organization, dateModified:item.updated_at,
    ...(item.kind==='article' ? {'@type':'Article',headline:item.title,author:organization,mainEntityOfPage:url}
      : {'@type':'WebPage',name:item.title, ...(app ? {about:{'@type':'SoftwareApplication',name:item.title,url:app}} : {})})
  };
  return JSON.stringify(schema).replace(/</g,'\\u003c');
}
