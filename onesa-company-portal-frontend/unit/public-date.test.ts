import assert from "node:assert/strict";
import test from "node:test";
import { publicDate } from "../src/lib/public-date.ts";

test("public dates use the visitor's language and the Heidelberg calendar day", () => {
  assert.equal(publicDate("2026-10-16T09:00:00Z", "en"), "16 Oct 2026");
  assert.equal(publicDate("2026-10-16T09:00:00Z", "de"), "16. Okt. 2026");
  assert.equal(publicDate("2026-12-31T23:30:00Z", "en"), "1 Jan 2027", "late UTC evenings are the next day in Heidelberg");
});
