/** Production Portal renderer with a synthetic loopback administration API. No database, provider or real record. */
import { spawn } from "node:child_process";
import { once } from "node:events";
import http from "node:http";
import { setTimeout as delay } from "node:timers/promises";

const at = (minutes) => new Date(Date.UTC(2026, 11, 10, 9, 0) - minutes * 60_000).toISOString();
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const enquiries = [
  ["Synthetic visitor A", "Example Robotics GmbH", "enterprise", "new"],
  ["Synthetic visitor B", "Example Farms", "partnership", "new"],
  ["Synthetic visitor C", "Example University", "research", "active"],
  ["Synthetic visitor D", "Example Media", "media", "closed"],
].map(([name, organization, category, status], i) => ({
  id: id(100 + i), category, name, email: `visitor-${i}@example.test`, organization,
  message: "Synthetic enquiry text for layout verification only.", locale: "en", status,
  owner_id: null, notes: "", follow_up_at: null, consent_at: at(60 * (i + 1)), created_at: at(60 * (i + 1)),
}));
const applications = [["Synthetic applicant A", "new"], ["Synthetic applicant B", "review"], ["Synthetic applicant C", "interview"]]
  .map(([name, status], i) => ({ id: id(200 + i), job_id: id(250), name, email: `applicant-${i}@example.test`,
    message: "Synthetic application text only.", file_id: id(300 + i), status, notes: "", consent_at: at(90 * (i + 1)),
    delete_after: at(-60 * 24 * 180), created_at: at(90 * (i + 1)) }));
const files = [["Synthetic product sheet", "internal", "pending", "clean"], ["Synthetic brochure", "public", "approved", "clean"], ["Synthetic upload", "confidential", "pending", "quarantine"]]
  .map(([title, classification, approval, scan_status], i) => ({ id: id(300 + i), filename: `synthetic-${i}.pdf`, mime: "application/pdf", size: 1024,
    title, classification, approval, scan_status, version: 1, archived: false, review_at: null, created_at: at(30 * (i + 1)) }));
const content = [["Synthetic product update", "article", "draft"], ["Synthetic about page", "page", "published"], ["Synthetic vacancy", "job", "published"]]
  .map(([title, kind, state], i) => ({ id: id(400 + i), kind, slug: `synthetic-${i}`, locale: "en", title, summary: "Synthetic summary.",
    body: "Synthetic body.", metadata: {}, state, publish_at: null, author_id: id(1), revision: 1, updated_at: at(20 * (i + 1)) }));
const templates = [["offer-letter", "Synthetic offer letter"], ["nda", "Synthetic NDA"]]
  .map(([key, title]) => ({ key, title, locale: "en", body: "Synthetic template body.", status: "draft", version: 1 }));
const audit = Array.from({ length: 6 }, (_, i) => ({ id: 900 + i, actor_id: i % 2 ? id(1) : null,
  action: ["auth.managed_login", "content.update", "enquiry.update", "file.upload", "settings.update", "auth.logout"][i],
  record_id: id(400 + i), request_id: `synthetic-request-${i}`, created_at: at(5 * (i + 1)) }));
const facts = [["company_name", "Synthetic Company UG", "verified"], ["registered_office", null, "missing"], ["vat_id", "DE000000000", "supplied"]]
  .map(([key, value, status]) => ({ key, value, status, source: status === "missing" ? "" : "Synthetic register extract", verified_by: null, verified_at: null }));
const services = [["portal", "Company Portal", "available"], ["ai", "Onesa AI", "available"], ["robot", "Onesa Robot", "stale"], ["mobile", "Onesa Mobile", "not_observed"]]
  .map(([sid, name, status]) => ({ id: sid, name, hosting: "Synthetic hosting description", url: "https://example.invalid/" + sid,
    dependencies: ["Synthetic database"], status, lastObservedState: status === "stale" ? "available" : null,
    observedAt: status === "not_observed" ? null : at(status === "stale" ? 30 : 1), source: "public_http", environment: "production", revision: null,
    scope: "Synthetic observation scope." }));
const list = (items, url, key = "status") => {
  const wanted = url.searchParams.get(key), search = (url.searchParams.get("search") || "").toLowerCase();
  const category = url.searchParams.get("category");
  const filtered = items.filter((item) => (!wanted || item[key] === wanted || item.state === wanted || item.approval === wanted)
    && (!category || item.category === category)
    && (!search || JSON.stringify(item).toLowerCase().includes(search)));
  return { items: filtered, page: Number(url.searchParams.get("page") || 1), limit: 20, total: filtered.length };
};

/** Start the synthetic API and the built production renderer; `state.role` may change between pages. */
export async function startAdminFixture({ port = 3358, managed = true, environment = "production", state = { role: "administrator", delayMs: 0, failDashboard: false } } = {}) {
  const origin = `http://127.0.0.1:${port}`;
  const requests = [];
  const api = http.createServer(async (req, res) => {
    const url = new URL(req.url, origin);
    requests.push(`${req.method} ${url.pathname}${url.search}${req.method === "GET" ? "" : ` csrf=${req.headers["x-csrf-token"] || "none"}`}`);
    const json = (data, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(data)); };
    if (state.delayMs) await delay(state.delayMs);
    const p = url.pathname;
    if (p === "/api/v1/auth/me") return state.role ? json({ user: { id: id(1), email: `${state.role}@example.test`, role: state.role, disabled: false }, csrf: "synthetic-csrf" })
      : json({ error: { code: "UNAUTHENTICATED", message: "Sign in", requestId: "synthetic" } }, 401);
    if (p === "/api/v1/auth/logout") return json({});
    if (p === "/api/v1/admin/dashboard") return state.failDashboard ? json({ error: { code: "UNAVAILABLE", message: "Synthetic outage", requestId: "synthetic-dashboard" } }, 503)
      : json({ enquiries: 2, partnerships: 1, applications: 1, documents: 2, drafts: 1, published: 2, pendingJobs: 0, releaseReady: false, publicationEnabled: true, publicationStage: "prelaunch" });
    if (p === "/api/v1/admin/enquiries") return json(list(enquiries, url));
    if (p === "/api/v1/admin/enquiries/assignees") return json({ items: [{ id: id(1), label: "Synthetic staff member" }] });
    if (p === "/api/v1/admin/applications") return json(list(applications, url));
    if (p === "/api/v1/admin/content") return json(list(content, url));
    if (p === "/api/v1/admin/files") return json(list(files, url));
    if (p.startsWith("/api/v1/admin/files/")) return json(files[0]);
    if (p === "/api/v1/admin/templates") return json(list(templates, url));
    if (p === "/api/v1/admin/users") return json({ items: [{ id: id(1), email: "administrator@example.test", role: "administrator", disabled: false }], page: 1, limit: 20, total: 1 });
    if (p === "/api/v1/admin/audit") return json({ items: audit, page: 1, limit: 20, total: audit.length });
    if (p === "/api/v1/admin/facts") return json({ items: facts });
    if (p === "/api/v1/admin/settings") return json({ legal: { impressumApproved: false, privacyApproved: false, recruitmentApproved: false, providersReviewed: false }, retention: { enquiryDays: 365, applicationDays: 180 } });
    if (p === "/api/v1/admin/infrastructure") return json({ checkedAt: at(0), staleAfterSeconds: 300, observationState: "loaded", services });
    if (p === "/api/v1/admin/processing/overview") return json({ jobs: [], storageDeletionJobs: [], oldestQueueAgeSeconds: 0, workerLastSuccessAt: at(2), workerState: "recent",
      backupLastSuccessAt: at(120), quarantineFiles: 1, scannerConfigurationPresent: true, scannerReadiness: "requires_runtime_evidence", emailConfigurationPresent: true,
      mailAcceptanceNote: "Synthetic mail note.", mutationRestrictions: ["Synthetic restriction."] });
    if (p === "/api/v1/admin/processing/jobs") return json({ items: [], page: 1, limit: 20, total: 0 });
    if (p === "/api/v1/admin/governance/overview") return json({ documents: 4, draftDocuments: 2, approvedDocuments: 2, decisionsAwaitingReview: 1, processorAssessmentsPending: 1,
      upcomingReviews: 0, missingEvidence: 1, automaticDeletionEnabled: false, publicPublicationEnabled: false, restrictions: ["Synthetic restriction."] });
    if (p.startsWith("/api/v1/admin/governance/")) return json({ items: [], page: 1, limit: 20, total: 0 });
    if (p === "/api/v1/admin/access/requests" || p === "/api/v1/admin/engineering/memberships") return json({ items: [] });
    return json({ error: { code: "FIXTURE_ROUTE", message: "Not in fixture", requestId: "synthetic" } }, 404);
  });
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "-p", String(port)], {
    env: { PATH: process.env.PATH, NODE_ENV: "production", PUBLIC_ORIGIN: origin, BACKEND_URL: "http://127.0.0.1:" + api.address().port,
      ONESA_IDENTITY_PORTAL_LOGIN: managed ? "managed" : "local", ONESA_IDENTITY_ISSUER: "https://provider.example.invalid/",
      ONESA_IDENTITY_UI_ORIGIN: "https://identity.example.invalid", ACCESS_REGISTRATION_ENABLED: "false",
      ...(environment ? { VERCEL_ENV: environment } : {}),
      // Portal-local staff administration exists only in the isolated loopback fixture.
      ...(managed ? {} : { ENGINEERING_LEGACY_TEST_FIXTURE: "true" }), NEXT_TELEMETRY_DISABLED: "1" },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const deadline = Date.now() + 30_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error("Isolated Portal exited");
    try { if ((await fetch(origin + "/admin/step-up-complete", { signal: AbortSignal.timeout(1000) })).status === 200) break; } catch { /* starting */ }
    if (Date.now() > deadline) throw new Error("Isolated Portal did not start");
    await delay(250);
  }
  return {
    origin, state, requests,
    async stop() {
      if (child.exitCode === null) {
        child.kill("SIGTERM");
        await Promise.race([once(child, "exit"), delay(3000)]);
        if (child.exitCode === null) child.kill("SIGKILL");
      }
      api.closeAllConnections();
      await new Promise((resolve) => api.close(resolve));
    },
  };
}
