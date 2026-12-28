/** Production Portal renderer and proxy with a synthetic backend and browser-intercepted OIDC provider. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import http from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, firefox, webkit, expect } from "@playwright/test";

const origin = "http://127.0.0.1:3357";
const issuer = "https://provider.example.invalid/";
const identityUi = "https://identity.example.invalid";
const target = "00000000-0000-4000-8000-000000000001";
const challenges = new Map();
const requests = [];
const providerStates = new Map();
const signInStates = new Map();
let signedIn = true;
let logoutDestination;
let logoutRequests = 0;
const api = http.createServer(async (req, res) => {
  const url = new URL(req.url, origin);
  const json = (data, status = 200, headers = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify(data));
  };
  const redirect = location => { res.writeHead(302, { location }); res.end(); };
  if (url.pathname === "/api/v1/auth/me") return signedIn
    ? json({ user: { id: target, role: "owner", email: "member@example.invalid" }, csrf: "synthetic-csrf" })
    : json({ error: { code: "AUTHENTICATION_REQUIRED" } }, 401);
  if (url.pathname === "/api/v1/auth/logout" && req.method === "POST") {
    if (req.headers.origin !== origin || req.headers["x-csrf-token"] !== "synthetic-csrf")
      return json({ error: { code: "CSRF", message: "Refresh the session." } }, 403);
    logoutRequests += 1;
    return json({ ok: true }, 200, { "x-onesa-logout-url": logoutDestination });
  }
  if (url.pathname === "/api/v1/auth/managed/start") {
    const next = url.searchParams.get("next");
    assert.ok(next === "/admin" || next?.startsWith("/admin#"));
    const state = randomBytes(24).toString("hex");
    signInStates.set(state, next);
    res.writeHead(303, { location: issuer + "authorize?state=" + state });
    return res.end();
  }
  if (url.pathname === "/api/v1/admin/governance/overview") return json({ restrictions: [], upcomingReviews: 0 });
  if (url.pathname === "/api/v1/admin/governance/requests" || (url.pathname === "/api/v1/admin/governance/holds" && req.method === "GET"))
    return json({ items: [], page: 1, total: 0 });
  if (url.pathname === "/api/v1/admin/governance/holds" && req.method === "POST") {
    if (req.headers["x-csrf-token"] !== "synthetic-csrf") return json({ error: { code: "CSRF" } }, 403);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    requests.push(body);
    const { stepUp, ...operation } = body;
    if (!stepUp?.managed) return json({ error: { code: "INVALID_PROOF" } }, 403);
    if (stepUp.receipt === undefined) {
      const challenge = randomBytes(32).toString("hex");
      challenges.set(challenge, { operation, verified: false });
      return json({ error: { code: "PROVIDER_STEP_UP_REQUIRED", message: "Verify this action with Onesa." } }, 403, { "x-onesa-step-up": challenge });
    }
    const item = challenges.get(stepUp.receipt);
    if (!item?.verified || JSON.stringify(item.operation) !== JSON.stringify(operation))
      return json({ error: { code: "STEP_UP_FAILED", message: "Verification expired or incomplete." } }, 403);
    challenges.delete(stepUp.receipt);
    return json({}, 201);
  }
  if (url.pathname === "/api/v1/auth/managed/step-up") {
    if (url.search || req.method !== "POST" || req.headers.origin !== origin) return json({ error: { code: "START" } }, 400);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const challenge = new URLSearchParams(Buffer.concat(chunks).toString()).get("challenge");
    if (!challenges.has(challenge)) return json({ error: { code: "CHALLENGE" } }, 400);
    const state = randomBytes(24).toString("hex");
    providerStates.set(state, challenge);
    res.writeHead(303, { location: issuer + "authorize?state=" + state,
      "set-cookie": "fixture-" + state + "=started; Path=/api/v1/auth/managed/callback; HttpOnly; SameSite=Lax" });
    return res.end();
  }
  if (url.pathname === "/api/v1/auth/managed/callback") {
    const state = url.searchParams.get("state");
    if (signInStates.has(state)) {
      const next = signInStates.get(state);
      signInStates.delete(state);
      signedIn = true;
      return redirect(next);
    }
    const item = challenges.get(providerStates.get(state));
    if (!item || !req.headers.cookie?.split("; ").includes("fixture-" + state + "=started")) return json({ error: { code: "STATE" } }, 400);
    item.verified = true;
    return redirect("/admin/step-up-complete");
  }
  return json({ error: { code: "FIXTURE_ROUTE" } }, 404);
});

let child, browser;
const engines = { chromium, firefox, webkit };
const browsers = (process.env.ONESA_TEST_BROWSERS || "chromium,firefox,webkit").split(",");
try {
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "-p", "3357"], {
    env: { PATH: process.env.PATH, NODE_ENV: "production", PUBLIC_ORIGIN: origin, BACKEND_URL: "http://127.0.0.1:" + api.address().port,
      ONESA_IDENTITY_PORTAL_LOGIN: "managed", ONESA_IDENTITY_ISSUER: issuer, ONESA_IDENTITY_UI_ORIGIN: identityUi, ACCESS_REGISTRATION_ENABLED: "false",
      NEXT_TELEMETRY_DISABLED: "1" }, stdio: ["ignore", "ignore", "inherit"],
  });
  await expect.poll(async () => {
    if (child.exitCode !== null) throw new Error("Isolated Portal exited");
    try { return (await fetch(origin + "/admin/step-up-complete", { signal: AbortSignal.timeout(1000) })).status; } catch { return 0; }
  }, { timeout: 20_000 }).toBe(200);
  // The Identity fixture implements the registered per-audience return destinations.
  // Portal never forwards an arbitrary callback or a product interaction to Identity.
  for (const path of ["/api/v1/access/register", "/api/v1/account/register", "/api/v1/admin/users"]) {
    const closed = await fetch(origin + path, { method: "POST", headers: { origin } });
    assert.equal(closed.status, 403, path);
    assert.equal((await closed.json()).error.code, "IDENTITY_ADMINISTRATION_MOVED", path);
  }
  // Released phone apps link to this Portal page, so it must keep leading to the working one.
  const deletion = await fetch(origin + "/account/delete", { redirect: "manual" });
  assert.deepEqual([deletion.status, deletion.headers.get("location")], [307, identityUi + "/delete-account"]);
  for (const engine of browsers) {
    assert(Object.hasOwn(engines, engine));
    const executablePath = engine === "chromium" ? process.env.ONESA_TEST_CHROMIUM_EXECUTABLE : undefined;
    browser = await engines[engine].launch({ executablePath });
    const context = await browser.newContext();
    context.setDefaultTimeout(15_000);
    context.setDefaultNavigationTimeout(20_000);
    const page = await context.newPage();
    await context.route(issuer + "authorize?*", route => {
      const state = new URL(route.request().url()).searchParams.get("state");
      return route.fulfill({ status: 200, contentType: "text/html", body:
        '<a href="' + origin + '/api/v1/auth/managed/callback?state=' + encodeURIComponent(state) + '">Confirm synthetic verification</a>' });
    });
    const registrations = [];
    await context.route(identityUi + "/register?*", async route => {
      const url = new URL(route.request().url());
      const audience = url.searchParams.get("audience");
      assert.deepEqual([...url.searchParams.keys()].sort(), ["audience", "platform", "product"]);
      assert.equal(url.searchParams.get("product"), "portal");
      assert.equal(url.searchParams.get("platform"), "web");
      assert(["user", "admin"].includes(audience));
      registrations.push(audience);
      const path = "/account/registered" + (audience === "admin" ? "?audience=admin" : "");
      await route.fulfill({contentType:"text/html",body:'<a href="' + origin + path + '">Return to Company Portal</a>'});
    });
    for (const [start, audience, expected] of [
      ["/access/register?audience=admin", "admin", "/account/registered?audience=admin"],
      ["/account/register", "user", "/account/registered"],
      ["/account/register?docs=synthetic_docs", "user", "/account?docs=synthetic_docs"],
      ["/account/register?interaction=synthetic_product", "user", "/account?interaction=synthetic_product"],
    ]) {
      await page.goto(origin + start);
      await page.getByRole("link", {name:"Return to Company Portal"}).click();
      await expect(page).toHaveURL(origin + expected);
      assert.equal(registrations.at(-1),audience);
      if (expected.startsWith("/account/registered")) {
        await expect(page.getByRole("heading", {name:"Company Portal"})).toBeVisible();
        await expect(page.getByText("Company Portal " + (audience === "admin" ? "administrator " : "") + "access requires approval.", {exact:false})).toBeVisible();
        const label = audience === "admin" ? "Sign in to the staff workspace" : "Manage your Onesa account";
        await expect(page.getByRole("link", {name:label})).toHaveAttribute("href", audience === "admin" ? "/api/v1/auth/managed/start?next=%2Fadmin" : "/account");
      }
    }
    signedIn = false;
    await page.goto(origin + "/admin#privacy/requests");
    const signIn = page.getByRole("link", {name:"Sign in", exact:true});
    await expect(signIn).toBeVisible();
    await expect(page.getByRole("link", {name:"Request administrator access"})).toBeVisible();
    await expect(page).toHaveURL(origin + "/admin#privacy/requests");
    const loginStart = "/api/v1/auth/managed/start";
    await expect(signIn).toHaveAttribute("href", loginStart + "?next=%2Fadmin%23privacy%2Frequests");
    let started;
    await context.route(url => url.origin === origin && url.pathname === loginStart, async route => {
      started = await route.fetch({maxRedirects:0});
      // Read the Portal proxy's redirect directly. WebKit may omit a
      // page response event once the mock issuer intercepts its navigation.
      await route.fulfill({status:200, contentType:"text/html", body:"<title>Synthetic Portal sign-in</title>"});
    }, {times:1});
    await signIn.click();
    await expect(page).toHaveTitle("Synthetic Portal sign-in");
    assert.ok(started);
    assert.equal(started.status(), 303);
    const authorize = new URL(started.headers().location);
    assert.equal(authorize.origin, new URL(issuer).origin);
    assert.equal(authorize.pathname, "/authorize");
    // Follow the app's issued redirect as a new navigation so Playwright can
    // serve the synthetic issuer without an external network request.
    await page.goto(authorize.href);
    await page.getByRole("link", {name:"Confirm synthetic verification"}).click();
    await expect(page).toHaveURL(origin + "/admin#privacy/requests");
    const seenUrls = [];
    context.on("request", request => seenUrls.push(request.url()));
    await page.goto(origin + "/admin#privacy/requests");
    await page.getByText("Create a hold", { exact: true }).click();
    const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Record hold" }) });
    await form.getByLabel("Exact record UUID").fill(target);
    await form.getByLabel("Preservation reason").fill("Synthetic browser verification.");
    await form.getByLabel("Identity/scope evidence references").fill("tests/synthetic");
    await expect(form.locator('input[type="password"]')).toHaveCount(0);
    const save = form.getByRole("button", { name: "Record hold" });
    const dialog = page.getByRole("dialog");

    const initial = requests.length;
    await save.click();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText("Verification was cancelled.", { exact: true })).toBeVisible();
    await expect(form.getByLabel("Preservation reason")).toHaveValue("Synthetic browser verification.");
    assert.equal(requests.length, initial + 1);

    await save.click();
    const popupEvent = context.waitForEvent("page");
    await dialog.getByRole("button", { name: "Verify with Onesa" }).click();
    const popup = await popupEvent;
    await popup.getByRole("link", { name: "Confirm synthetic verification" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText("Hold recorded. Existing deletion routes enforce it.")).toBeVisible();
    const { stepUp, ...operation } = requests.at(-1);
    assert.match(stepUp.receipt, /^[a-f0-9]{64}$/);
    assert.deepEqual(requests.at(-2), { ...operation, stepUp: { managed: true } });

    await page.evaluate(() => { window.open = () => null; });
    await save.click();
    await dialog.getByRole("button", { name: "Verify with Onesa" }).click();
    await expect(dialog.getByRole("status")).toContainText("blocked");
    const newTab = context.waitForEvent("page");
    await dialog.getByRole("link", { name: "Open verification in a new tab" }).click();
    const tab = await newTab;
    await tab.getByRole("link", { name: "Confirm synthetic verification" }).click();
    await expect(tab.getByRole("heading", { name: "Verification complete" })).toBeVisible();
    await dialog.getByRole("button", { name: "I completed verification" }).click();
    await expect(page.getByText("Hold recorded. Existing deletion routes enforce it.")).toBeVisible();
    assert.equal(requests.length, initial + 5);
    assert.deepEqual(requests.at(-2).id, requests.at(-1).id);
    assert.notEqual(requests.at(-1).id, operation.id);

    for (const request of requests.slice(initial)) {
      if (request.stepUp.receipt) assert(seenUrls.every(url => !url.includes(request.stepUp.receipt)));
    }
    const logoutPage = await context.newPage();
    const logoutUrl = new URL("oidc/logout", issuer);
    logoutUrl.searchParams.set("client_id", "portal-web");
    logoutUrl.searchParams.set("post_logout_redirect_uri", origin + "/en");
    let providerVisits = 0;
    const beforeLogout = logoutRequests;
    await context.route(logoutUrl.href, async route => {
      assert.equal(logoutRequests, beforeLogout + 1);
      assert.equal(route.request().isNavigationRequest(), true);
      providerVisits += 1;
      await route.fulfill({ contentType: "text/html", body:
        '<a href="' + origin + '/en">Return after synthetic sign-out</a>' });
    });
    logoutDestination = logoutUrl.href;
    await logoutPage.goto(origin + "/admin");
    await logoutPage.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(logoutPage).toHaveURL(logoutUrl.href);
    await logoutPage.getByRole("link", { name: "Return after synthetic sign-out" }).click();
    await expect(logoutPage).toHaveURL(origin + "/en");
    assert.equal(providerVisits, 1);
    logoutUrl.searchParams.set("post_logout_redirect_uri", "https://outside.example.invalid/");
    logoutDestination = logoutUrl.href;
    await logoutPage.goto(origin + "/admin");
    await logoutPage.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(logoutPage).toHaveURL(origin + "/en");
    assert.equal(logoutRequests, beforeLogout + 2);
    assert.equal(providerVisits, 1);
    await context.close();
    await browser.close();
    browser = null;
    console.log(engine + " verified the managed operation, cancellation, original form, blocked-popup return and sign-out through the Portal proxy.");
  }
} finally {
  await browser?.close();
  if (child && child.exitCode === null) {
    child.kill("SIGTERM");
    await Promise.race([once(child, "exit"), delay(3000)]);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
  api.closeAllConnections();
  await new Promise(resolve => api.close(resolve));
}
