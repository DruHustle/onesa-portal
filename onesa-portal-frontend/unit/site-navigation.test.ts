import assert from "node:assert/strict";
import test from "node:test";
import { activeSection, languageSwitchPath, primarySections } from "../src/lib/site-navigation.ts";

const params = (value = "") => new URLSearchParams(value);

test("header lists the five primary sections in their existing order", () => {
  assert.deepEqual([...primarySections], ["about", "products", "technology", "careers", "contact"]);
});

test("the current section is marked for its own pages and details only", () => {
  assert.equal(activeSection("/en/about", "en"), "about");
  assert.equal(activeSection("/de/products/onesa-drone", "de"), "products");
  assert.equal(activeSection("/en/careers/synthetic-role", "en"), "careers");
  for (const path of ["/", "/en", "/de", "/en/news", "/en/industries", "/en/aboutus", "/en/contactless", "/account", "/admin"])
    assert.equal(activeSection(path, "en"), null, path);
  assert.equal(activeSection("/de/about", "en"), null, "another locale never marks the current page");
});

test("language switching keeps the existing paths and bounded filters", () => {
  assert.equal(languageSwitchPath("/", "en", params()), "/de");
  assert.equal(languageSwitchPath("/en", "en", params()), "/de");
  assert.equal(languageSwitchPath("/de", "de", params()), "/");
  assert.equal(languageSwitchPath("/en/contact", "en", params("topic=industrial")), "/de/contact?topic=industrial");
  assert.equal(languageSwitchPath("/de/news", "de", params("q=robot&page=2&category=x&utm_source=y")), "/en/news?q=robot&category=x&page=2");
  assert.equal(languageSwitchPath("/en/news", "en", params("q=" + "a".repeat(300))), "/de/news?q=" + "a".repeat(200));
  assert.equal(languageSwitchPath("/en/products/onesa-drone", "en", params("q=")), "/de/products/onesa-drone");
});
