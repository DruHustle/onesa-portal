import test from 'node:test';
import assert from 'node:assert/strict';
import {structuredContent} from '../src/lib/public-product.mjs';

test('Article structured data names the article and cannot close its script tag', () => {
  const url = 'https://onesa.eu/en/news/onesa-joins-nvidia-inception';
  const item = {kind: 'article', slug: 'onesa-joins-nvidia-inception', title: '</script><script>alert(1)</script>', summary: 'A & B', updated_at: '2026-12-13T12:00:00Z'};
  const data = structuredContent(item, url, 'en');
  assert.ok(!data.includes('<'));
  const schema = JSON.parse(data);
  assert.equal(schema['@type'], 'Article');
  assert.equal(schema.headline, item.title);
  assert.equal(schema.mainEntityOfPage, url);
  assert.equal(schema.inLanguage, 'en');
  assert.equal(schema.publisher.name, 'Onesa UG');
});
