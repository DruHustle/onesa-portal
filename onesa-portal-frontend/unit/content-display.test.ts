import assert from "node:assert/strict";
import test from "node:test";
import { contentEyebrow, inlineSegments, slotPlacement } from "../src/lib/content-display.ts";

test("CMS links render only for https and site-relative destinations", () => {
  assert.deepEqual(inlineSegments("See [the event page](https://websummit.com/web-summit-2026/)."), [
    { text: "See " },
    { text: "the event page", href: "https://websummit.com/web-summit-2026/", external: true },
    { text: "." },
  ]);
  assert.deepEqual(inlineSegments("Read [Onesa Factory](/en/products/onesa-factory)"), [
    { text: "Read " },
    { text: "Onesa Factory", href: "/en/products/onesa-factory", external: false },
  ]);
  for (const unsafe of [
    "[x](javascript:alert(1))",
    "[x](//evil.example/path)",
    "[x](http://plain.example)",
    "[x](data:text/html,hi)",
    "[x](mailto:a@example.com)",
    '[x](https://a.example/"onmouseover=1)',
  ]) {
    assert.ok(inlineSegments(unsafe).every((segment) => !segment.href || segment.href.startsWith("https://a.example/")), unsafe);
  }
  assert.deepEqual(inlineSegments("[x](javascript:alert(1))"), [{ text: "[x](javascript:alert(1))" }]);
  assert.deepEqual(inlineSegments("Plain text only"), [{ text: "Plain text only" }]);
  assert.deepEqual(inlineSegments(""), [{ text: "" }]);
});

test("the eyebrow shows the category, or a translated section name instead of a bare kind", () => {
  assert.equal(contentEyebrow("article", "Company news", "en"), "Company news");
  assert.equal(contentEyebrow("article", "  ", "en"), "News");
  assert.equal(contentEyebrow("article", undefined, "de"), "Neuigkeiten");
  assert.equal(contentEyebrow("research", "", "de"), "Forschung");
  assert.equal(contentEyebrow("unknown", "", "en"), "Onesa");
});

test("figures keep their place and never disappear when a body gets shorter", () => {
  assert.deepEqual([...slotPlacement(4, [0, 1, 2, 3])], [[0, [0]], [1, [1]], [2, [2]], [3, [3]]]);
  assert.deepEqual([...slotPlacement(2, [3, 0, 1])], [[0, [0]], [1, [1, 3]]]);
  assert.deepEqual([...slotPlacement(0, [0])], []);
});
