import test from 'node:test';
import assert from 'node:assert/strict';
import {structuredContent,productLink} from '../src/lib/public-product.mjs';
import {companySitemap} from '../src/lib/company-sitemap.ts';
test('Published product and news canonicals are present once, with trusted application links',()=>{
  const origin='https://onesa.eu';
  const items=['onesa-factory','onesa-farmer','onesa-logistics','onesa-mobile','pasofi','onesa-ai-robot','onesa-ai-platform'].map(slug=>({kind:'product',slug}));
  items.push({kind:'article',slug:'onesa-joins-nvidia-inception'});
  const records=items.map(item=>({...item,locale:'en',title:'</script>',summary:'A & B',updated_at:'2026-12-12T20:00:00Z'}));
  const pages=companySitemap(origin,true,records);
  assert.equal(pages.filter(p=>p.url.includes('/en/products/')).length,8);
  for(const item of records){
    const url=origin+'/en/'+(item.kind==='article'?'news':'products')+'/'+item.slug;
    assert.equal(pages.filter(p=>p.url===url).length,1);
    const data=structuredContent(item,url,'en');
    assert.ok(!data.includes('<'));
    const schema=JSON.parse(data);
    assert.equal(schema.url,url);
    if(item.kind==='product')assert.ok(new URL(schema.about.url).hostname.endsWith('.onesa.eu'));
    else assert.equal(schema.headline,item.title);
  }
  assert.equal(productLink('admin'),null);
  assert.equal(productLink('https://example.net'),null);
  assert.equal(productLink('pasofi'),'https://pasofi.mobile.onesa.eu/');
});
