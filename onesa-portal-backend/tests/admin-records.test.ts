import "./local-environment.js";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

if (!process.env.TEST_DATABASE_URL || !new URL(process.env.TEST_DATABASE_URL).pathname.endsWith("_test"))
  throw new Error("TEST_DATABASE_URL must reference an isolated PostgreSQL test database");
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.STORAGE_DIR = await mkdtemp(join(tmpdir(), "onesa-portal-records-"));
const { db } = await import("../src/services/db.js");
const { migrate } = await import("../src/services/migrate.js");
const { env } = await import("../src/config/env.js");
const { encrypt, hash, passwordHash, token } = await import("../src/auth/crypto.js");
const { signSessionAuthentication } = await import("../src/auth/session-proof.js");
const { liveGrantSession } = await import("../src/identity/accounts.js");
const { requestAdminLink } = await import("../src/auth/access.js");
const { generatePDF } = await import("../src/documents/pdf.js");
const { buildApp } = await import("../src/app.js");
await migrate();
await db.query("TRUNCATE audit,jobs,sessions,applications,files,enquiries,revisions,content,users,rate_limits RESTART IDENTITY CASCADE");
const app = await buildApp({ logging: false });
await app.ready();
after(async () => { await app.close(); await db.end(); await rm(process.env.STORAGE_DIR!, { recursive: true, force: true }); });

const origin = process.env.PUBLIC_ORIGIN || "http://localhost:3300";
async function staff(role: string) {
  const id = randomUUID(), email = `${role}-${id}@example.test`, raw = token(), csrf = token();
  await db.query("INSERT INTO users(id,email,password_hash,role,mfa_secret) VALUES($1,$2,$3,$4,$5)",
    [id, email, passwordHash("Synthetic records password"), role, encrypt("JBSWY3DPEHPK3PXP")]);
  await db.query("INSERT INTO sessions(token_hash,user_id,csrf,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')", [hash(raw), id, csrf]);
  return { id, email, raw, headers: { cookie: `onesa_session=${raw}; onesa_mfa_session=${encodeURIComponent(signSessionAuthentication(raw, Date.now()))}`, origin, "x-csrf-token": csrf } };
}
const owner = await staff("owner"), business = await staff("business"), hr = await staff("hr");
const pdf = (await generatePDF("Synthetic", "Synthetic document")).toString("base64");
async function enquiry(message = "Synthetic message") {
  const id = randomUUID();
  await db.query("INSERT INTO enquiries(id,category,name,email,message,locale) VALUES($1,'general','Synthetic Person','person@example.test',$2,'en')", [id, message]);
  return id;
}
async function upload(title: string, parentId?: string) {
  const response = await app.inject({ method: "POST", url: "/api/v1/admin/files", headers: business.headers,
    payload: { filename: "synthetic.pdf", base64: pdf, title, classification: "public", ...(parentId ? { parentId } : {}) } });
  assert.equal(response.statusCode, 201, response.body);
  await db.query("UPDATE files SET scan_status='clean' WHERE id=$1", [response.json().id]);
  return response.json().id as string;
}
const approve = (id: string, extra = {}) => app.inject({ method: "PATCH", url: `/api/v1/admin/files/${id}`, headers: owner.headers,
  payload: { title: "Synthetic", classification: "public", approval: "approved", reviewAt: null, archived: false, ...extra } });
const publicStatus = async (id: string) => (await app.inject({ url: `/api/v1/public/files/${id}/download` })).statusCode;

test("a live document stays online until its replacement is approved", async () => {
  const first = await upload("Original");
  assert.equal((await approve(first)).statusCode, 200);
  assert.equal(await publicStatus(first), 200);
  const second = await upload("Replacement", first);
  assert.equal(await publicStatus(first), 200);
  assert.equal(await publicStatus(second), 404);
  assert.equal((await approve(second)).statusCode, 200);
  assert.equal(await publicStatus(first), 404);
  assert.equal(await publicStatus(second), 200);
});

test("a rescan changes a document only when the scanner gives a verdict", async () => {
  const id = await upload("Rescanned");
  assert.equal((await approve(id)).statusCode, 200);
  const rescan = () => app.inject({ method: "POST", url: `/api/v1/admin/files/${id}/scan`, headers: owner.headers, payload: {} });
  const unavailable = await rescan();
  assert.equal(unavailable.statusCode, 503);
  assert.equal(unavailable.json().error.code, "SCANNER_UNAVAILABLE");
  assert.equal(await publicStatus(id), 200);
  const server = createServer(socket => { let answered = false; socket.on("error", () => undefined);
    socket.on("data", () => { if (!answered) { answered = true; socket.end("stream: Synthetic-Signature FOUND\0"); } }); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const before = { host: env.CLAMAV_HOST, port: env.CLAMAV_PORT };
  env.CLAMAV_HOST = "127.0.0.1"; env.CLAMAV_PORT = address.port;
  try {
    const rejected = await rescan();
    assert.equal(rejected.statusCode, 200, rejected.body);
    assert.equal(rejected.json().scan_status, "rejected"); assert.equal(rejected.json().approval, "pending");
    assert.equal(await publicStatus(id), 404);
  } finally { env.CLAMAV_HOST = before.host; env.CLAMAV_PORT = before.port; await new Promise<void>(resolve => server.close(() => resolve())); }
});

test("a document opened in chunks is recorded once in the audit", async () => {
  const id = await upload("Audited");
  const chunk = (visibility: string, index = 0) => app.inject({ url: `/api/v1/${visibility}/files/${id}/chunks/${index}`, ...(visibility === "admin" ? { headers: owner.headers } : {}) });
  assert.equal((await chunk("admin")).statusCode, 200);
  assert.equal((await chunk("admin", 1)).statusCode, 400);
  assert.equal((await approve(id)).statusCode, 200);
  assert.equal((await chunk("public")).statusCode, 200);
  const rows = (await db.query("SELECT action,actor_id FROM audit WHERE record_id=$1 AND action LIKE '%download%' ORDER BY id", [id])).rows;
  assert.deepEqual(rows, [{ action: "document.downloaded", actor_id: owner.id }, { action: "document.public_download", actor_id: null }]);
  const listed = await app.inject({ url: `/api/v1/admin/audit?search=${encodeURIComponent(owner.email)}`, headers: owner.headers });
  assert.equal(listed.statusCode, 200, listed.body);
  assert.ok(listed.json().items.length > 0);
  assert.ok(listed.json().items.every((item: { actor_email: string }) => item.actor_email === owner.email));
  // An empty page counts matches through the second query.
  const beyond = await app.inject({ url: `/api/v1/admin/audit?page=99&search=${encodeURIComponent(owner.email)}`, headers: owner.headers });
  assert.equal(beyond.statusCode, 200, beyond.body); assert.equal(beyond.json().total, listed.json().total);
});

test("a save based on an outdated record is refused and keeps the newer edit", async () => {
  const id = await enquiry(), url = `/api/v1/admin/enquiries/${id}`;
  const followUpAt = new Date(Date.now() + 86400000).toISOString();
  const loaded = { status: "new", notes: "", ownerId: null, followUpAt: null };
  const save = (notes: string, expected?: object) => app.inject({ method: "PATCH", url, headers: business.headers,
    payload: { status: "active", notes, ownerId: business.id, followUpAt, ...(expected ? { expected } : {}) } });
  assert.equal((await save("First person", loaded)).statusCode, 200);
  const stale = await save("Second person", loaded);
  assert.equal(stale.statusCode, 409); assert.equal(stale.json().error.code, "STALE_RECORD");
  assert.equal((await db.query("SELECT notes FROM enquiries WHERE id=$1", [id])).rows[0].notes, "First person");
  const current = (await app.inject({ url: "/api/v1/admin/enquiries", headers: business.headers })).json().items.find((item: { id: string }) => item.id === id);
  assert.equal((await save("Second person", { status: current.status, notes: current.notes, ownerId: current.owner_id, followUpAt: current.follow_up_at })).statusCode, 200);
  assert.equal((await save("Older client without an expectation")).statusCode, 200);

  const file = await upload("Conflict");
  const seen = { title: "Conflict", classification: "public", approval: "pending", reviewAt: null, archived: false };
  assert.equal((await approve(file, { expected: seen })).statusCode, 200);
  assert.equal((await approve(file, { title: "Overwritten", expected: seen })).statusCode, 409);

  const job = randomUUID(), application = randomUUID();
  await db.query("INSERT INTO content(id,kind,slug,locale,title,body,state) VALUES($1,'job',$2,'en','Synthetic','Synthetic','draft')", [job, job]);
  await db.query("INSERT INTO applications(id,job_id,name,email,file_id,delete_after) VALUES($1,$2,'Synthetic','applicant@example.test',$3,now()+interval '1 day')", [application, job, await upload("CV")]);
  const review = (notes: string) => app.inject({ method: "PATCH", url: `/api/v1/admin/applications/${application}`, headers: hr.headers,
    payload: { status: "review", notes, expected: { status: "new", notes: "" } } });
  assert.equal((await review("First reviewer")).statusCode, 200);
  assert.equal((await review("Second reviewer")).statusCode, 409);
});

test("search matches typed punctuation literally and unusable text is a caller error", async () => {
  const percent = await enquiry("A 100% synthetic_case with a \\ sign"); await enquiry("Plain words");
  for (const search of ["100%", "synthetic_case", "\\"]) {
    const found = await app.inject({ url: `/api/v1/admin/enquiries?search=${encodeURIComponent(search)}`, headers: business.headers });
    assert.deepEqual(found.json().items.map((item: { id: string }) => item.id), [percent], search);
  }
  for (const url of ["/api/v1/admin/enquiries?search=%00", "/api/v1/public/content?search=%00"]) {
    const refused = await app.inject({ url, headers: business.headers });
    assert.equal(refused.statusCode, 400, url); assert.equal(refused.json().error.code, "VALIDATION");
  }
});

test("renewing a staff session keeps product sessions that it authorized", async () => {
  const person = await staff("administrator"), grant = randomUUID();
  await db.query("INSERT INTO identity_grant_sessions(grant_id,user_id,source_token_hash,source_kind,authenticated_at,amr,expires_at) VALUES($1,$2,$3,'portal',now(),ARRAY['pwd','otp'],now()+interval '1 hour')", [grant, person.id, hash(person.raw)]);
  assert.ok(await liveGrantSession(grant, person.id));
  const renewed = await app.inject({ method: "POST", url: "/api/v1/auth/renew", headers: person.headers, payload: {} });
  assert.equal(renewed.statusCode, 200, renewed.body);
  assert.ok(await liveGrantSession(grant, person.id));
  assert.equal((await db.query("SELECT 1 FROM sessions WHERE token_hash=$1", [hash(person.raw)])).rowCount, 0);
});

test("ordinary members never receive a staff sign-in link", async () => {
  const member = randomUUID(), email = `member-${member}@example.test`;
  await db.query("INSERT INTO users(id,email,password_hash,role,mfa_secret) VALUES($1,$2,$3,'member',$4)", [member, email, passwordHash("Synthetic records password"), encrypt("JBSWY3DPEHPK3PXP")]);
  await requestAdminLink(email);
  assert.equal((await db.query("SELECT 1 FROM access_links WHERE user_id=$1", [member])).rowCount, 0);
});
