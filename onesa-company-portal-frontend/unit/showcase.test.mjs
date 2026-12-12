import test from 'node:test';
import assert from 'node:assert/strict';
import {showcase,categoryOf,lookup} from '../src/lib/showcase.mjs';
import {companySitemap} from '../src/lib/company-sitemap.ts';
test('Only public canonical pages, with matching translations and unique content',()=>{
  const pages=companySitemap('https://onesa.eu',true);
  assert.equal(new Set(pages.map(p=>p.url)).size,pages.length);
  assert.equal(pages.filter(p=>p.url.includes('/products/')).length,16);
  assert.equal(pages.filter(p=>p.url.includes('/news/')).length,6);
  for(const item of showcase){
    const section=categoryOf(item);
    assert.equal(lookup(section,item.slug),item);
    assert.equal(lookup('careers',item.slug),undefined);
    for(const lang of ['en','de']){
      const url='https://onesa.eu/'+lang+'/'+section+'/'+item.slug;
      assert.equal(pages.find(p=>p.url===url)?.alternates.languages[lang],url);
      assert.ok(item[lang][1].length>=100);
    }
  }
});
