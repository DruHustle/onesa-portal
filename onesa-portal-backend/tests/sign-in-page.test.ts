import { test } from "node:test";
import assert from "node:assert/strict";
import { signInPage } from "../src/auth/sign-in-page.js";

test("managed sign-in outcome pages are escaped, unindexed and keep a way forward", () => {
  const retry = signInPage(
    "retry",
    '/api/v1/auth/managed/start?next=%2Fadmin&x="><script>',
  );
  assert.ok(
    retry.includes(
      'href="/api/v1/auth/managed/start?next=%2Fadmin&amp;x=&quot;&gt;&lt;script&gt;"',
    ),
  );
  assert.ok(!retry.includes("<script>"));
  assert.ok(retry.includes('<meta name="robots" content="noindex, nofollow">'));
  assert.ok(retry.includes("prefers-color-scheme:dark"));
  const access = signInPage("access", "/ignored");
  assert.ok(access.includes("Company Portal access required"));
  assert.ok(
    !access.includes("/ignored"),
    "an unapproved account must not be sent straight back into the same sign-in",
  );
  assert.ok(access.includes('href="/account"'));
  const verification = signInPage("verification");
  assert.ok(verification.includes("return to your original Portal window"));
});
