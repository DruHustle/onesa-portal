/** Company administration navigation, role areas, URL state and layout against the production renderer and a synthetic API. */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { chromium, firefox, webkit, expect } from "@playwright/test";
import { startAdminFixture } from "./admin-workspace-fixture.mjs";

const engines = { chromium, firefox, webkit };
const browsers = (process.env.ONESA_TEST_BROWSERS || "chromium,firefox,webkit").split(",");
const identityAdmin = "https://identity.example.invalid/admin?product=portal";
const areas = ["Overview", "Content", "People and requests", "Governance", "System"];
await mkdir("test-results/admin-workspace", { recursive: true });

const params = (page) => Object.fromEntries(new URL(page.url()).searchParams);
const navLabels = (page) => page.locator("#admin-sections .admin-nav-label").allInnerTexts();
async function openSection(page, name, phone) {
  if (phone) {
    const toggle = page.getByRole("button", { name: /^Sections/ });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
  }
  await page.getByRole("navigation", { name: "Administration" }).getByRole("button", { name, exact: true }).click();
  await expect(page.locator("#workspace-heading")).toHaveText(name);
  await expect(page.locator("#workspace-heading")).toBeFocused();
  if (phone) await expect(page.getByRole("navigation", { name: "Administration" })).toBeHidden();
}
async function checkLayout(page, label) {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Horizontal overflow: ${label}`);
  const audit = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  assert.deepEqual(audit.violations.map((item) => `${item.id}: ${item.nodes.map((node) => node.target).join(" ")}`), [], label);
}
/** Words in the figure titles that the layout splits over two lines. */
const splitWords = (page) => page.locator(".admin-stats h3").evaluateAll((titles) => titles.flatMap((title) =>
  [...title.textContent.matchAll(/\S+/g)].filter((word) => {
    const range = document.createRange();
    range.setStart(title.firstChild, word.index);
    range.setEnd(title.firstChild, word.index + word[0].length);
    return new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size > 1;
  }).map(([word]) => word)));

const managed = await startAdminFixture({ port: 3368, managed: true });
let browser;
try {
  for (const engine of browsers) {
    assert(Object.hasOwn(engines, engine), engine);
    browser = await engines[engine].launch();
    for (const [width, scheme] of [[1280, "light"], [1280, "dark"], [390, "light"], [360, "dark"]]) {
      const phone = width < 960;
      const label = `${engine} ${width} ${scheme}`;
      const context = await browser.newContext({ viewport: { width, height: 844 }, colorScheme: scheme });
      context.setDefaultTimeout(15_000);
      const page = await context.newPage();
      managed.state.role = "administrator";
      await page.goto(managed.origin + "/admin");
      await expect(page.getByRole("heading", { level: 1, name: "Company workspace" })).toBeVisible();
      await expect(page.locator("#workspace-heading")).toHaveText("Queues and exceptions");
      await expect(page.locator(".admin-account-role")).toContainText("Administrator");
      // An empty status region stays in the accessibility tree without drawing an empty bar.
      await expect(page.locator("[data-workspace-notice]")).toHaveText("");
      assert.equal(await page.locator("[data-workspace-notice]").evaluate((node) => node.getBoundingClientRect().height), 0, label);
      const nav = page.getByRole("navigation", { name: "Administration" });
      const toggle = page.getByRole("button", { name: /^Sections/ });
      if (phone) {
        await expect(nav).toBeHidden();
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        const heading = await page.locator("#workspace-heading").boundingBox();
        assert(heading && heading.y < 844 / 2, `Section heading is not near the top on ${label}`);
        await toggle.click();
        await expect(nav).toBeVisible();
        await page.keyboard.press("Tab");
        await page.keyboard.press("Escape");
        await expect(nav).toBeHidden();
        await expect(toggle).toBeFocused();
        await toggle.click();
      } else {
        await expect(toggle).toBeHidden();
        await expect(nav).toBeVisible();
      }
      assert.deepEqual((await navLabels(page)).map((text) => text.toLowerCase()), [...areas, "Onesa Intranet", "Staff and administrators"].map((text) => text.toLowerCase()), label);
      await expect(nav.getByRole("link", { name: "Intranet", exact: true })).toHaveAttribute("href", "/intranet");
      const exit = nav.getByRole("link", { name: /Manage in Onesa Identity/ });
      await expect(exit).toHaveAttribute("href", identityAdmin);
      await expect(exit).toHaveAttribute("referrerpolicy", "no-referrer");
      await expect(nav.getByRole("button", { name: "Staff and access", exact: true })).toHaveCount(0);
      await expect(nav.getByRole("button", { name: "Queues and exceptions", exact: true })).toHaveAttribute("aria-current", "page");
      await page.screenshot({ path: `test-results/admin-workspace/${engine}-${width}-${scheme}-menu.png`, fullPage: true });
      await checkLayout(page, label + " overview");
      if (phone) { await toggle.click(); await expect(nav).toBeHidden(); }

      // Overview rows open the existing queues with their filters.
      await page.getByRole("button", { name: /New enquiries/ }).click();
      await expect(page.locator("#workspace-heading")).toHaveText("Enquiries and follow-ups");
      await expect.poll(() => params(page)).toMatchObject({ section: "Enquiries", page: "1", status: "new" });
      await expect.poll(() => managed.requests.some((line) => line.startsWith("GET /api/v1/admin/enquiries?") && line.includes("status=new"))).toBe(true);
      await expect(page.getByText("Page 1 · 2 records", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Reset filters", exact: true }).click();
      await expect(page.getByText("Page 1 · 4 records", { exact: true })).toBeVisible();
      await page.getByLabel("Search records", { exact: true }).fill("visitor C");
      await page.getByLabel("Search records", { exact: true }).press("Enter");
      await expect.poll(() => params(page).search).toBe("visitor C");
      await expect(page.getByText("Page 1 · 1 record", { exact: true })).toBeVisible();
      const record = page.getByRole("button", { name: /Synthetic visitor C/ });
      await record.click();
      await expect(record).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByRole("heading", { name: "Synthetic visitor C", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Delete personal data", exact: true })).toBeVisible();
      await checkLayout(page, label + " enquiries");
      await page.screenshot({ path: `test-results/admin-workspace/${engine}-${width}-${scheme}-enquiry.png`, fullPage: true });

      // Section navigation keeps history and filter URLs; Back restores the previous section.
      await openSection(page, "Audit history", phone);
      await expect.poll(() => params(page)).toEqual({ section: "Audit", page: "1" });
      await expect(page.getByRole("region", { name: "Audit history records" })).toBeVisible();
      await checkLayout(page, label + " audit");
      await page.goBack();
      await expect(page.locator("#workspace-heading")).toHaveText("Enquiries and follow-ups");
      await openSection(page, "Privacy governance", phone);
      await expect(page.getByRole("navigation", { name: "Privacy governance" }).getByRole("button", { name: "Privacy Overview", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "My security", exact: true }).click();
      await expect(page.locator("#workspace-heading")).toHaveText("My security");
      await expect(page.getByRole("button", { name: "My security", exact: true })).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("link", { name: "Manage credentials and MFA in Onesa Identity" })).toHaveAttribute("href", "https://identity.example.invalid/account");

      // Deep links keep their meaning; a section outside the role falls back to the overview.
      await page.goto(managed.origin + "/admin?section=Applications&page=1&status=review");
      await expect(page.locator("#workspace-heading")).toHaveText("Applications and CVs");
      await expect(page.getByLabel("Filter by status")).toHaveValue("review");
      await expect(page.getByText("Page 1 · 1 record", { exact: true })).toBeVisible();
      managed.state.role = "business";
      await page.goto(managed.origin + "/admin?section=Infrastructure");
      await expect(page.locator("#workspace-heading")).toHaveText("Queues and exceptions");
      if (phone) await toggle.click();
      assert.deepEqual((await navLabels(page)).map((text) => text.toLowerCase()), ["overview", "content", "people and requests", "onesa intranet"], label);
      assert.deepEqual(await nav.getByRole("button").allInnerTexts(), ["Queues and exceptions", "Media and documents", "Templates", "Enquiries and follow-ups"], label);
      assert.deepEqual(await nav.getByRole("link").allInnerTexts(), ["Intranet"], label);
      await checkLayout(page, label + " business");
      await context.close();
    }
    const context = await browser.newContext();
    const page = await context.newPage();
    managed.state.role = "administrator";
    // Figure titles keep whole words at the widths where the section menu and the columns change.
    await page.goto(managed.origin + "/admin?section=Background+Processing");
    await expect(page.locator(".admin-stats h3")).toHaveCount(4);
    for (const width of [320, 391, 760, 959, 960, 1024, 1199, 1200, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      assert.deepEqual(await splitWords(page), [], `${engine} ${width} operations titles`);
    }
    // Signing out still sends the session's CSRF token.
    await page.goto(managed.origin + "/admin");
    await expect(page.locator("#workspace-heading")).toHaveText("Queues and exceptions");
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect.poll(() => managed.requests.includes("POST /api/v1/auth/logout csrf=synthetic-csrf")).toBe(true);
    await context.close();
    await browser.close();
    browser = null;
    console.log(`${engine} verified administration areas, phone section menu, URL state, roles, layout and accessibility.`);
  }
} finally {
  await browser?.close();
  await managed.stop();
}

// Portal-local user administration (isolated loopback fixture only) keeps "Staff and access" as a section.
const local = await startAdminFixture({ port: 3369, managed: false });
try {
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await page.goto(local.origin + "/admin?section=Users");
  await expect(page.locator("#workspace-heading")).toHaveText("Staff and access");
  const nav = page.getByRole("navigation", { name: "Administration" });
  await expect(nav.getByRole("button", { name: "Staff and access", exact: true })).toHaveAttribute("aria-current", "page");
  assert.deepEqual(await nav.getByRole("link").allInnerTexts(), ["Intranet"], "local staff administration");
  await checkLayout(page, "local users");
  console.log("chromium verified Portal-local staff administration.");
} finally {
  await browser?.close();
  await local.stop();
}
