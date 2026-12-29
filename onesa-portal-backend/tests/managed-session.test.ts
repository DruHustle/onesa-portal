import "./local-environment.js";
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import type { FastifyInstance } from "fastify";

// A Portal session lasts for the working day of one authenticator code while
// Onesa Identity keeps confirming the sign-in it came from.
const origin = "https://portal.example.test",
  issuer = "https://identity.example.test/",
  account = "https://account.example.test",
  audience = "https://portal-api.example.test",
  clientId = "portal-web",
  ns = "https://onesa.eu/claims/",
  prefix = "/api/v1/auth/managed",
  subject = "auth0|staff",
  userId = randomUUID();
type Question = { session: string; bearer?: string };
type Answer = () => Response | Promise<Response>;
let app: FastifyInstance,
  db: (typeof import("../src/services/db.js"))["db"],
  hash: (value: string) => string,
  portal: typeof import("../src/auth/managed-portal.js"),
  sessions: typeof import("../src/auth/managed-session.js"),
  privateKey: CryptoKey,
  jwk: object;
let nonce = "",
  factorAge = 0,
  operationNonce: string | undefined,
  questions: Question[] = [],
  answer: Answer;

const now = () => Math.floor(Date.now() / 1000);
let mfaTime = 0;
const standing = (change: object = {}) =>
  Response.json({
    active: true,
    user_id: userId,
    product: "portal",
    roles: ["owner"],
    mfa_time: mfaTime,
    ...change,
  });
const sign = (claims: object, resource: string) =>
  new SignJWT({ ...claims })
    .setProtectedHeader({ alg: "RS256", kid: "test" })
    .setIssuer(issuer)
    .setAudience(resource)
    .setSubject(subject)
    .setIssuedAt()
    .setExpirationTime("2h")
    .sign(privateKey);
async function transport(
  input: string,
  init: { body?: unknown; headers?: unknown; method: string; redirect?: string },
) {
  const url = new URL(String(input));
  if (url.origin === account) {
    assert.equal(url.pathname + url.search, "/internal/staff-session");
    assert.equal(init.method, "POST");
    assert.equal(init.redirect, "error");
    const body = JSON.parse(String(init.body)) as Record<string, string>;
    assert.deepEqual(Object.keys(body).sort(), ["audience", "session"]);
    assert.equal(body.audience, audience);
    const bearer = new Headers(init.headers as HeadersInit).get("authorization");
    questions.push({ session: body.session!, ...(bearer ? { bearer } : {}) });
    return answer();
  }
  switch (url.pathname) {
    case "/.well-known/openid-configuration":
      return Response.json({
        issuer,
        authorization_endpoint: issuer + "authorize",
        token_endpoint: issuer + "oauth/token",
        jwks_uri: issuer + "jwks",
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
      });
    case "/jwks":
      return Response.json({ keys: [jwk] });
    case "/oauth/token":
      mfaTime = now() - factorAge;
      return Response.json({
        token_type: "Bearer",
        access_token: await sign(
          {
            [ns + "user_id"]: userId,
            [ns + "roles"]: ["owner"],
            [ns + "products"]: ["portal"],
            [ns + "mfa_time"]: mfaTime,
            ...(operationNonce
              ? { [ns + "operation_mfa_nonce"]: operationNonce }
              : {}),
          },
          audience,
        ),
        id_token: await sign({ nonce, auth_time: now() }, clientId),
      });
    default:
      throw Error("Unexpected address " + url.href);
  }
}
const cookies = (response: { cookies: { name: string; value: string }[] }) =>
  response.cookies.map((c) => c.name + "=" + c.value).join("; ");
async function build(
  standingOnly?: Partial<ReturnType<typeof portal.portalProvider>>,
  logging = false,
) {
  const { buildApp } = await import("../src/app.js");
  return buildApp({
    logging,
    managedPortalProvider: {
      ...portal.portalProvider(portal.managedConfig(), transport),
      ...standingOnly,
    },
  });
}
async function signIn(target = app) {
  const started = await target.inject({ url: prefix + "/start?next=%2Fadmin" });
  const auth = new URL(started.headers.location!);
  nonce = auth.searchParams.get("nonce")!;
  const signed = await target.inject({
    url:
      prefix +
      "/callback?" +
      new URLSearchParams({
        state: auth.searchParams.get("state")!,
        code: "test-code",
      }),
    headers: { cookie: cookies(started) },
  });
  assert.equal(signed.headers.location, "/admin", signed.body);
  const token = signed.cookies.find((c) => c.name === "onesa_session")!.value;
  return { cookie: cookies(signed), token };
}
const me = (cookie: string, target = app) =>
  target.inject({ url: "/api/v1/auth/me", headers: { cookie } });
const stored = async (token: string) =>
  (
    await db.query<{ lease: number; end: number }>(
      `SELECT extract(epoch FROM expires_at-now())::float8 AS lease,
        extract(epoch FROM managed_expires_at)::float8 AS end FROM sessions WHERE token_hash=$1`,
      [hash(token)],
    )
  ).rows[0];
/** Moves the moment by which Identity must have confirmed the session. */
const leaseEnds = (token: string, seconds: number) =>
  db.query(
    "UPDATE sessions SET expires_at=now()+$2*interval '1 second' WHERE token_hash=$1",
    [hash(token), seconds],
  );
const settled = () => new Promise((resolve) => setTimeout(resolve, 60));

before(async () => {
  if (!process.env.TEST_DATABASE_URL)
    throw Error("Isolated loopback test database required");
  Object.assign(process.env, {
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    PUBLIC_ORIGIN: origin,
    SESSION_KEY: randomUUID() + randomUUID(),
    ONESA_IDENTITY_PORTAL_LOGIN: "managed",
    ONESA_IDENTITY_ADMINISTRATION: "external",
    ONESA_IDENTITY_ISSUER: issuer,
    ONESA_IDENTITY_ACCOUNT_ORIGIN: account,
    ONESA_IDENTITY_PORTAL_AUDIENCE: audience,
    ONESA_IDENTITY_PORTAL_CLIENT_ID: clientId,
    ONESA_IDENTITY_PORTAL_CLIENT_SECRET: randomUUID(),
  });
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  jwk = { ...(await exportJWK(pair.publicKey)), kid: "test", alg: "RS256", use: "sig" };
  ({ db } = await import("../src/services/db.js"));
  ({ hash } = await import("../src/auth/crypto.js"));
  portal = await import("../src/auth/managed-portal.js");
  sessions = await import("../src/auth/managed-session.js");
  await (await import("../src/services/migrate.js")).migrate();
  await db.query(
    "INSERT INTO users(id,email,password_hash,role) VALUES ($1,$2,'unused','owner')",
    [userId, userId + "@example.invalid"],
  );
  app = await build();
});
after(async () => {
  await app?.close();
  await db?.end();
});
beforeEach(async () => {
  // These tests sign in more often than one address may.
  await db.query("DELETE FROM rate_limits WHERE key LIKE 'managed-portal-start:%'");
  questions = [];
  answer = () => standing();
  factorAge = 0;
  operationNonce = undefined;
});

test("a sign-in lasts for the eight hours of its code, and Identity is asked every few minutes", async () => {
  factorAge = 600;
  const { cookie, token } = await signIn();
  assert.equal(questions.length, 1);
  const named = questions[0]!;
  assert.match(named.session, /^portal:[\w-]{43}$/);
  assert.match(named.bearer!, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  assert.ok(!named.session.includes(token) && !named.session.includes(hash(token)));
  const begun = (await stored(token))!;
  assert.equal(Math.round(begun.end), mfaTime + 28800);
  assert.ok(begun.lease > 290 && begun.lease <= 300);

  assert.equal((await me(cookie)).statusCode, 200);
  await leaseEnds(token, 125);
  assert.equal((await me(cookie)).statusCode, 200);
  assert.equal(questions.length, 1, "nothing to ask yet");

  // Close to the end of the five minutes nobody waits: the answer comes meanwhile.
  let release = () => {};
  answer = () => new Promise((resolve) => (release = () => resolve(standing())));
  await leaseEnds(token, 100);
  assert.equal((await me(cookie)).statusCode, 200);
  assert.equal((await me(cookie)).statusCode, 200);
  await settled();
  assert.equal(questions.length, 2, "one question for both");
  release();
  await settled();
  assert.deepEqual(questions[1], { session: named.session }, "the same name, and no token");
  assert.ok((await stored(token))!.lease > 290);

  // After a break the first requests wait for one answer.
  answer = () => standing();
  await leaseEnds(token, -3600);
  const back = await Promise.all(Array.from({ length: 6 }, () => me(cookie)));
  assert.deepEqual(back.map((r) => r.statusCode), Array(6).fill(200));
  assert.equal(questions.length, 3);
  const later = (await stored(token))!;
  assert.ok(later.lease > 290 && later.lease <= 300);
  assert.equal(later.end, begun.end, "the end of the day never moves");
});

test("the working day ends eight hours after the code, whatever Identity says", async () => {
  const { cookie, token } = await signIn();
  await db.query(
    "UPDATE sessions SET expires_at=now()+interval '20 seconds',managed_expires_at=now()+interval '30 seconds' WHERE token_hash=$1",
    [hash(token)],
  );
  assert.equal((await me(cookie)).statusCode, 200);
  await settled();
  const last = (await stored(token))!;
  assert.ok(last.lease > 25 && last.lease <= 30, "the last minutes are not lengthened");
  await db.query(
    "UPDATE sessions SET expires_at=now()-interval '1 second',managed_expires_at=now()-interval '1 second' WHERE token_hash=$1",
    [hash(token)],
  );
  const asked = questions.length;
  assert.equal((await me(cookie)).statusCode, 401);
  assert.equal(questions.length, asked);
});

for (const [reason, refusal] of Object.entries<Answer>({
  "access was withdrawn": () => Response.json({ active: false }),
  "the role is another one": () => standing({ roles: ["editor"] }),
  "the sign-in is another person's": () => standing({ user_id: randomUUID() }),
}))
  test("the session ends for good when " + reason, async () => {
    const { cookie, token } = await signIn();
    const other = await signIn();
    answer = refusal;
    await leaseEnds(token, -1);
    const refused = await me(cookie);
    assert.equal(refused.statusCode, 401);
    assert.equal(refused.json().error.code, "AUTH_REQUIRED");
    assert.equal(await stored(token), undefined);
    answer = () => standing();
    assert.equal((await me(cookie)).statusCode, 401);
    assert.equal((await me(other.cookie)).statusCode, 200);
    const recorded = await db.query(
      "SELECT 1 FROM audit WHERE actor_id=$1 AND action='auth.managed_session_ended'",
      [userId],
    );
    assert.ok(recorded.rowCount);
    await db.query("DELETE FROM audit WHERE action='auth.managed_session_ended'");
  });

test("signing out never waits for Identity", async () => {
  for (const [path, everywhere] of [["logout", false], ["revoke", true]] as const) {
    answer = () => standing();
    const { cookie, token } = await signIn();
    const other = await signIn();
    const csrf = (await me(cookie)).json().csrf;
    answer = () => new Response(null, { status: 502 });
    await leaseEnds(token, -600);
    assert.equal((await me(cookie)).statusCode, 503);
    const asked = questions.length;
    const leave = (headers: object) =>
      app.inject({
        method: "POST",
        url: "/api/v1/auth/" + path,
        headers: { cookie, origin, ...headers },
        payload: {},
      });
    assert.equal((await leave({})).statusCode, 403, "only the page itself may ask for it");
    const left = await leave({ "x-csrf-token": csrf });
    assert.equal(left.statusCode, 200, left.body);
    assert.equal(left.cookies.find((c) => c.name === "onesa_session")!.value, "");
    assert.equal(questions.length, asked);
    answer = () => standing();
    assert.equal((await me(cookie)).statusCode, 401);
    assert.equal((await me(other.cookie)).statusCode, everywhere ? 401 : 200);
  }
  // A session that is over, or a disabled account, is not signed in any more.
  const { cookie, token } = await signIn();
  const headers = { cookie, origin, "x-csrf-token": (await me(cookie)).json().csrf };
  const leave = () =>
    app.inject({ method: "POST", url: "/api/v1/auth/logout", headers, payload: {} });
  await db.query("UPDATE users SET disabled=true WHERE id=$1", [userId]);
  assert.equal((await leave()).statusCode, 401);
  await db.query("UPDATE users SET disabled=false WHERE id=$1", [userId]);
  await db.query(
    "UPDATE sessions SET expires_at=now()-interval '1 second',managed_expires_at=now()-interval '1 second' WHERE token_hash=$1",
    [hash(token)],
  );
  assert.equal((await leave()).statusCode, 401);
});

test("more than five minutes at once, as an earlier version gives them, are confirmed first", async () => {
  const lengthened = async () => {
    answer = () => standing();
    const session = await signIn();
    await db.query("UPDATE sessions SET expires_at=managed_expires_at WHERE token_hash=$1", [
      hash(session.token),
    ]);
    return session;
  };
  const kept = await lengthened();
  assert.equal((await me(kept.cookie)).statusCode, 200);
  assert.ok((await stored(kept.token))!.lease <= 300);
  const withdrawn = await lengthened();
  answer = () => Response.json({ active: false });
  assert.equal((await me(withdrawn.cookie)).statusCode, 401);
  assert.equal(await stored(withdrawn.token), undefined);
  const unconfirmed = await lengthened();
  answer = () => new Response(null, { status: 502 });
  assert.equal((await me(unconfirmed.cookie)).statusCode, 503);
  const without = await build({ standing: undefined });
  try {
    assert.equal((await me(unconfirmed.cookie, without)).statusCode, 401);
  } finally {
    await without.close();
  }
});

test("the question keeps to its own connection, not to an upload's shared transaction", async () => {
  const { inTransaction, transaction } = await import("../src/services/db.js");
  const { cookie, token } = await signIn();
  let release = () => {};
  answer = () => new Promise((resolve) => (release = () => resolve(standing())));
  await leaseEnds(token, 100);
  await assert.rejects(
    transaction((client) =>
      inTransaction(client, async () => {
        assert.equal((await me(cookie)).statusCode, 200);
        await settled();
        release();
        await settled();
        throw Error("rolled back");
      }),
    ),
    /rolled back/,
  );
  assert.ok((await stored(token))!.lease > 290, "Identity's answer is not undone with the upload");
});

test("the log says when a sign-in keeps its first five minutes only, and why", async () => {
  const logged = await build({}, true);
  try {
    for (const [why, silent] of [
      [{ reason: "refused" }, () => Response.json({ active: false })],
      [{ reason: "NoAnswer", status: 403 }, () => new Response("<!doctype html>", { status: 403 })],
      [{ reason: "NoAnswer", status: 502 }, () => new Response(null, { status: 502 })],
      [{ reason: "TypeError" }, () => { throw new TypeError("fetch failed"); }],
    ] as [object, Answer][]) {
      answer = silent;
      const warned: object[] = [];
      const warn = logged.log.warn;
      logged.log.warn = ((entry: object) => void warned.push(entry)) as typeof warn;
      try {
        await signIn(logged);
      } finally {
        logged.log.warn = warn;
      }
      assert.deepEqual(warned, [why]);
    }
  } finally {
    await logged.close();
  }
});

test("a refusal during the five minutes ends the session with the next request", async () => {
  const { cookie, token } = await signIn();
  answer = () => Response.json({ active: false });
  await leaseEnds(token, 60);
  assert.equal((await me(cookie)).statusCode, 200);
  await settled();
  assert.equal((await me(cookie)).statusCode, 401);
});

for (const [reason, silence] of Object.entries<Answer>({
  "is offline": () => {
    throw new TypeError("fetch failed");
  },
  "has a fault": () => new Response(null, { status: 502 }),
  "is busy": () => new Response(null, { status: 429 }),
  "is an earlier version without this address": () => new Response("<!doctype html>", { status: 403 }),
  "is hidden behind another page": () => new Response("<!doctype html>", { status: 404 }),
  "cannot read the question": () => new Response(null, { status: 400 }),
  "answers nonsense": () => Response.json({ active: "yes" }),
  "answers a page": () => new Response("<!doctype html>"),
}))
  test("nobody is signed out while Identity " + reason, async () => {
    const { cookie, token } = await signIn();
    answer = silence;
    await leaseEnds(token, 60);
    assert.equal((await me(cookie)).statusCode, 200, "the five minutes still count");
    await settled();
    assert.equal((await me(cookie)).statusCode, 200);
    await leaseEnds(token, -1);
    const waiting = await me(cookie);
    assert.equal(waiting.statusCode, 503, "but no longer than that");
    assert.equal(waiting.json().error.code, "IDENTITY_UNAVAILABLE");
    assert.match(waiting.json().error.message, /could not be confirmed just now. Try again/);
    answer = () => standing();
    assert.equal((await me(cookie)).statusCode, 200);
  });

test("without Identity's word a session keeps its first five minutes only", async () => {
  for (const silent of [
    () => new Response("<!doctype html>", { status: 403 }),
    () => Response.json({ active: false }),
    () => new Response(null, { status: 503 }),
    () => {
      throw new TypeError("fetch failed");
    },
    () => standing({ user_id: randomUUID() }),
    () => standing({ roles: ["editor"] }),
    () => standing({ mfa_time: mfaTime + 60 }),
  ] satisfies Answer[]) {
    answer = silent;
    const { cookie, token } = await signIn();
    const session = (await stored(token))!;
    assert.ok(session.end - now() <= 300);
    assert.equal((await me(cookie)).statusCode, 200);
    // Nothing to ask about: a question would only end these five minutes early.
    const asked = questions.length;
    await db.query(
      "UPDATE sessions SET expires_at=now()+interval '60 seconds',managed_expires_at=now()+interval '60 seconds' WHERE token_hash=$1",
      [hash(token)],
    );
    assert.equal((await me(cookie)).statusCode, 200);
    assert.equal(questions.length, asked);
    answer = () => standing();
    await db.query(
      "UPDATE sessions SET expires_at=now()-interval '1 second',managed_expires_at=now()-interval '1 second' WHERE token_hash=$1",
      [hash(token)],
    );
    assert.equal((await me(cookie)).statusCode, 401);
    assert.equal(questions.length, asked);
  }
  // The same without an account service, also for sessions from before.
  const { cookie, token } = await signIn();
  const without = await build({ standing: undefined });
  try {
    assert.equal((await me(cookie, without)).statusCode, 200);
    await leaseEnds(token, -1);
    assert.equal((await me(cookie, without)).statusCode, 401);
    assert.equal((await me(cookie)).statusCode, 200);
    const short = await signIn(without);
    assert.ok((await stored(short.token))!.end - now() <= 300);
  } finally {
    await without.close();
  }
});

test("a disabled account or a changed Portal role ends at once, without a question", async () => {
  const { cookie } = await signIn();
  const asked = questions.length;
  await db.query("UPDATE users SET disabled=true WHERE id=$1", [userId]);
  assert.equal((await me(cookie)).statusCode, 401);
  await db.query("UPDATE users SET disabled=false,role='editor' WHERE id=$1", [userId]);
  assert.equal((await me(cookie)).statusCode, 401);
  await db.query("UPDATE users SET role='owner' WHERE id=$1", [userId]);
  assert.equal(questions.length, asked);
});

test("renewing the session cookie lengthens nothing and keeps the sign-in's name", async () => {
  const { cookie, token } = await signIn();
  const headers = {
    cookie,
    origin,
    "x-csrf-token": (await me(cookie)).json().csrf,
  };
  await leaseEnds(token, 200);
  const before = (await stored(token))!;
  const renewed = await app.inject({
    method: "POST",
    url: "/api/v1/auth/renew",
    headers,
    payload: {},
  });
  assert.equal(renewed.statusCode, 200, renewed.body);
  const fresh = renewed.cookies.find((c) => c.name === "onesa_session")!.value;
  const session = (await stored(fresh))!;
  assert.ok(session.lease <= before.lease && session.lease > before.lease - 5);
  assert.equal(session.end, before.end);
  assert.equal((await me(cookie)).statusCode, 401);
  await leaseEnds(fresh, -1);
  assert.equal((await me("onesa_session=" + fresh)).statusCode, 200);
  assert.equal(questions.at(-1)!.session, questions[0]!.session);
});

test("a sensitive change can be verified across the end of the five minutes", async () => {
  const { cookie, token } = await signIn();
  const headers = {
    cookie,
    origin,
    "x-csrf-token": (await me(cookie)).json().csrf,
  };
  const target = randomUUID();
  await db.query(
    "INSERT INTO enquiries(id,category,name,email,message,locale) VALUES($1,'general','Synthetic','member@example.invalid','Isolated fixture only','en')",
    [target],
  );
  const submit = (receipt?: string) =>
    app.inject({
      method: "POST",
      url: "/api/v1/admin/governance/holds",
      headers,
      payload: {
        id: target,
        target: { kind: "enquiry", id: target },
        reason: "Synthetic retention verification",
        evidenceRefs: ["tests/managed-session"],
        stepUp: { managed: true, ...(receipt ? { receipt } : {}) },
      },
    });
  await leaseEnds(token, 130);
  const attempt = await submit();
  assert.equal(attempt.json().error.code, "PROVIDER_STEP_UP_REQUIRED", attempt.body);
  const receipt = attempt.headers["x-onesa-step-up"] as string;
  const time = (
    await db.query<{ left: number }>(
      "SELECT extract(epoch FROM expires_at-now())::float8 AS left FROM portal_operation_challenges WHERE challenge_hash=$1",
      [hash(receipt)],
    )
  ).rows[0]!.left;
  assert.ok(time > 290 && time <= 300, "the full five minutes to verify");
  const started = await app.inject({
    method: "POST",
    url: prefix + "/step-up",
    payload: "challenge=" + receipt,
    headers: { cookie, origin, "content-type": "application/x-www-form-urlencoded" },
  });
  assert.equal(started.statusCode, 303, started.body);
  const auth = new URL(started.headers.location!);
  nonce = operationNonce = auth.searchParams.get("nonce")!;
  await leaseEnds(token, -30);
  const asked = questions.length;
  const verified = await app.inject({
    url:
      prefix +
      "/callback?" +
      new URLSearchParams({ state: auth.searchParams.get("state")!, code: "test-code" }),
    headers: { cookie: cookies(started) },
  });
  assert.equal(verified.headers.location, "/admin/step-up-complete", verified.body);
  assert.equal(questions.length, asked, "a verification is no new sign-in");
  const end = (await stored(token))!.end;
  const done = await submit(receipt);
  assert.equal(done.statusCode, 200, done.body);
  assert.equal(questions.length, asked + 1);
  assert.equal((await stored(token))!.end, end, "nor a longer day");
});

test("the clean-up keeps a session that only waits for its next confirmation", async () => {
  const waiting = await signIn(),
    over = await signIn();
  await leaseEnds(waiting.token, -3600);
  await db.query(
    "UPDATE sessions SET expires_at=now()-interval '1 second',managed_expires_at=now()-interval '1 second' WHERE token_hash=$1",
    [hash(over.token)],
  );
  const { tick } = await import("../src/jobs/worker.js");
  await tick();
  assert.ok(await stored(waiting.token));
  assert.equal(await stored(over.token), undefined);
  assert.equal((await me(waiting.cookie)).statusCode, 200);
});

test("the account service follows the issuer, and only a plain HTTPS origin replaces it", () => {
  const configured = process.env.ONESA_IDENTITY_ACCOUNT_ORIGIN;
  try {
    delete process.env.ONESA_IDENTITY_ACCOUNT_ORIGIN;
    assert.equal(sessions.accountServiceOrigin("https://auth.onesa.eu/"), "https://account.onesa.eu");
    assert.equal(sessions.accountServiceOrigin(issuer), undefined);
    assert.equal(sessions.signInStanding({ audience }), undefined);
    process.env.ONESA_IDENTITY_ACCOUNT_ORIGIN = "";
    assert.equal(sessions.accountServiceOrigin("https://auth.onesa.eu/"), undefined);
    process.env.ONESA_IDENTITY_ACCOUNT_ORIGIN = account;
    assert.equal(sessions.accountServiceOrigin("https://auth.onesa.eu/"), account);
    for (const invalid of ["http://account.example.test", account + "/", account + "/path", "https://user@account.example.test", "account"]) {
      process.env.ONESA_IDENTITY_ACCOUNT_ORIGIN = invalid;
      assert.throws(() => sessions.accountServiceOrigin(issuer), invalid);
    }
  } finally {
    process.env.ONESA_IDENTITY_ACCOUNT_ORIGIN = configured;
  }
});
