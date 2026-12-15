import assert from "node:assert/strict";
import test from "node:test";
import { articlePreview, inceptionImageId, inceptionSlug, factorySlug, searchSlug, factoryCopy, inceptionCopy, readingMinutes, searchCopy, storyImages } from "../src/lib/news-stories.ts";
import { existsSync } from "node:fs";

/** The same shape in both languages: every list has the same length and every text is filled in. */
function shape(value: unknown, path: string, other: unknown): void {
  if (Array.isArray(value)) {
    assert.ok(Array.isArray(other), path);
    assert.equal(value.length, (other as unknown[]).length, `${path} has the same number of entries in English and German`);
    value.forEach((entry, i) => shape(entry, `${path}[${i}]`, (other as unknown[])[i]));
  } else if (value && typeof value === "object") {
    assert.deepEqual(Object.keys(value).sort(), Object.keys(other as object).sort(), path);
    for (const [key, entry] of Object.entries(value)) shape(entry, `${path}.${key}`, (other as Record<string, unknown>)[key]);
  } else if (typeof value === "string") {
    assert.equal(typeof other, "string", path);
    if (!path.endsWith("cover.caption")) assert.ok(value.trim() && (other as string).trim(), `${path} is filled in`);
  } else assert.equal(typeof value, typeof other, path);
}

test("every visual story is complete in English and German", () => {
  for (const [name, copy] of Object.entries({ factoryCopy, searchCopy, inceptionCopy })) shape(copy.en, name, copy.de);
});

test("benchmark figures match the published qualification report", () => {
  for (const locale of ["en", "de"] as const) {
    assert.deepEqual(searchCopy[locale].benchmark.runs.map((run) => run.score), [12, 45, 47]);
    assert.deepEqual(searchCopy[locale].facts.map((fact) => fact.value), ["45 / 48", "47 / 48", "12 / 48"]);
    assert.equal(searchCopy[locale].setup.tiles[0].value, "48");
    assert.equal(searchCopy[locale].setup.tiles[1].value, "24");
  }
});

test("German links stay in German and every story image exists in both widths", () => {
  for (const area of inceptionCopy.de.lab.areas) assert.match(area.href, /^\/de\//);
  for (const area of inceptionCopy.en.lab.areas) assert.match(area.href, /^\/en\//);
  for (const image of Object.values(storyImages)) {
    for (const width of image.widths) assert.ok(existsSync(new URL(`../public${image.base}-${width}.webp`, import.meta.url)), `${image.base}-${width}.webp`);
  }
});

test("reading time rounds up and never shows zero minutes", () => {
  assert.equal(readingMinutes(""), 1);
  assert.equal(readingMinutes("word ".repeat(225)), 1);
  assert.equal(readingMinutes("word ".repeat(226)), 2);
});

test('shared news uses public media first and keeps the default when there is no image', () => {
  const origin = 'https://onesa.eu';
  const id = 'efd5b937-dcd1-4c4b-b349-ffcc55b53d43';
  const article = {slug: 'new-story', title: 'Onesa', metadata: {}};
  for (const locale of ['en', 'de'] as const) {
    const preview = (slug: string, imageId?: string) =>
      articlePreview({...article, slug, metadata: {imageId, imageAlt: '  Cover  '}}, locale, origin);
    assert.equal(preview(inceptionSlug, inceptionImageId)?.url, origin + '/social/articles/inception.jpg');
    assert.equal(preview(inceptionSlug, id)?.url, origin + '/social/articles/' + id + '.jpg');
    assert.equal(preview(factorySlug)?.alt, factoryCopy[locale].cover.alt);
    assert.equal(preview('onesa-web-summit-2026')?.url, origin + '/social/articles/lisbon.jpg');
    assert.equal(preview(article.slug, id)?.alt, 'Cover');
    assert.equal(preview(article.slug), undefined);
    assert.equal(preview(searchSlug), undefined);
    assert.equal(preview(article.slug, 'https://example.com/x.png'), undefined);
    assert.equal(preview(article.slug, '../../admin'), undefined);
  }
});
