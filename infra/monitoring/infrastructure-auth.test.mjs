import assert from 'node:assert/strict';
import { test, before } from 'node:test';
import { generateKeyPair, exportJWK, SignJWT, jwtDecrypt, base64url } from 'jose';
const worker = (await import(process.env.INFRASTRUCTURE_TEST_WORKER || './it-infrastructure-worker.mjs')).default;
import { INFRASTRUCTURE_ORIGIN as origin, AUTH0_ISSUER as issuer, INFRASTRUCTURE_CLIENT_ID as client,
  SESSION_COOKIE, TRANSACTION_COOKIE, LOGOUT_COOKIE, ROLE_CLAIM, GRANT_CLAIM } from './infrastructure-auth.mjs';
import { testEnv, testCsrf, sessionToken, authenticatedRequest } from './test-fixtures.mjs';

let signingKey, publicJwk;
before(async () => {
  const keys = await generateKeyPair('RS256');
  signingKey = keys.privateKey;
  publicJwk = {...await exportJWK(keys.publicKey), kid: 'synthetic-key', alg: 'RS256', use: 'sig'};
});
const get = path => new Request(origin + path);
const call = (path, env = testEnv) => worker.fetch(get(path), env);
const setCookies = response => response.headers.getSetCookie();
function namedCookie(response, name) {
  return setCookies(response).find(value => value.startsWith(`${name}=`))?.split(';')[0];
}
async function begin(path = '/auth/login') {
  const response = await call(path);
  const location = new URL(response.headers.get('location'));
  return {response, location, transaction: namedCookie(response, TRANSACTION_COOKIE)};
}
async function withSecondBoundaryClock(work) {
  const RealDate = globalThis.Date;
  let milliseconds = RealDate.now();
  const next = () => { const value = milliseconds; milliseconds += 1000; return value; };
  // Both clock APIs cross a second boundary on every read, including inside the bundled libraries.
  globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [next()])); }
    static now() { return next(); }
  };
  try { return await work(); }
  finally { globalThis.Date = RealDate; }
}
async function finish({claims = {}, tokenResponse, badSignature = false, stateOverride, noTransaction = false,
  crossSecondBoundaries = false} = {}) {
  const login = await begin();
  const now = Math.floor(Date.now() / 1000);
  const key = badSignature ? (await generateKeyPair('RS256')).privateKey : signingKey;
  const idToken = await new SignJWT({iss: issuer, aud: client, sub: 'auth0|synthetic-admin',
    iat: now, exp: now + 36000, nonce: login.location.searchParams.get('nonce'),
    email: 'synthetic-admin@example.invalid', email_verified: true, [GRANT_CLAIM]: 'assigned', [ROLE_CLAIM]: 'administrator', ...claims})
    .setProtectedHeader({alg: 'RS256', kid: publicJwk.kid}).sign(key);
  const calls = [];
  const previous = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    calls.push({url: String(url), options});
    if (String(url) === issuer + 'oauth/token') {
      if (tokenResponse) return tokenResponse();
      return Response.json({access_token: 'synthetic-opaque-access-token', token_type: 'Bearer',
        expires_in: 86400, id_token: idToken});
    }
    if (String(url) === issuer + '.well-known/jwks.json') return Response.json({keys: [publicJwk]});
    throw new Error('Unexpected test network destination');
  };
  let response;
  try {
    const params = new URLSearchParams({code: 'synthetic-one-use-code',
      state: stateOverride ?? login.location.searchParams.get('state')});
    const callback = () => worker.fetch(new Request(`${origin}/auth/callback?${params}`, {
      headers: noTransaction ? {} : {cookie: login.transaction}}), testEnv);
    response = await (crossSecondBoundaries ? withSecondBoundaryClock(callback) : callback());
  } finally { globalThis.fetch = previous; }
  return {...login, response, calls, idToken, tokenIssuedAt: now};
}

test('all protected content requires a configured authenticated session', async () => {
  for (const path of ['/', '/index.html', '/dashboard.js', '/api/status']) {
    assert.equal((await call(path, {})).status, 503, path);
    const response = await call(path);
    assert.equal(response.status, path.startsWith('/api/') ? 401 : 303, path);
    assert.equal(response.headers.get('cache-control'), 'private, no-store, max-age=0');
    assert.doesNotMatch(await response.text(), /Runtime &amp; network|MONITORS|services|onesa-ao\.sentry\.io/);
  }
});
test('canonical origin is enforced even for an authentic session and public routes', async () => {
  for (const target of ['https://onesa-it-infrastructure.workers.dev/', 'http://it-infrastructure.onesa.eu/',
    'https://other.onesa.eu/favicon.svg', 'https://it-infrastructure.onesa.eu:8443/']) {
    const response = await worker.fetch(await authenticatedRequest(new Request(target)), testEnv);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('location'), null);
  }
});
test('favicon and crawler exclusion are public; auth methods and unknown auth routes are constrained', async () => {
  assert.equal((await call('/favicon.svg', {})).status, 200);
  assert.equal((await call('/robots.txt', {})).status, 200);
  assert.equal((await call('/signed-out')).status, 200);
  assert.equal((await call('/auth/logout')).status, 200);
  assert.equal((await call('/auth/not-real')).status, 404);
  assert.equal((await worker.fetch(new Request(origin + '/auth/login', {method: 'POST'}), testEnv)).status, 404);
});
test('login uses direct Auth0 with fresh state, nonce, S256 PKCE, no API audience or step-up', async () => {
  const first = await begin(), second = await begin();
  assert.equal(first.response.status, 303);
  assert.equal(first.location.origin, 'https://auth.onesa.eu');
  assert.equal(first.location.pathname, '/authorize');
  const params = first.location.searchParams;
  assert.equal(params.get('client_id'), client);
  assert.equal(params.get('redirect_uri'), `${origin}/auth/callback`);
  assert.equal(params.get('response_type'), 'code');
  assert.equal(params.get('scope'), 'openid email profile');
  assert.equal(params.get('connection'), 'Username-Password-Authentication');
  assert.equal(params.get('code_challenge_method'), 'S256');
  for (const parameter of ['audience', 'prompt', 'acr_values', 'max_age', 'offline_access']) assert.equal(params.has(parameter), false);
  for (const parameter of ['state', 'nonce', 'code_challenge']) {
    assert.match(params.get(parameter), /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(params.get(parameter), second.location.searchParams.get(parameter));
  }
  assert.match(setCookies(first.response)[0], /; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=600$/);
  assert.ok(!first.transaction.includes(params.get('state')));
});
test('a denied SSO session can switch accounts without broadening the Auth0 transaction', async () => {
  const denied = await finish({claims: {[ROLE_CLAIM]: 'viewer', [GRANT_CLAIM]: undefined}});
  assert.equal(denied.response.status, 403);
  const html = await denied.response.text();
  assert.match(html, /href="\/auth\/switch-account">Use another Onesa account<\/a>/);
  const ordinary = await begin();
  assert.equal(ordinary.location.searchParams.has('prompt'), false);
  const first = await begin('/auth/switch-account?connection=other&redirect_uri=https://example.invalid');
  const second = await begin('/auth/switch-account');
  for (const transaction of [first, second]) {
    const params = transaction.location.searchParams;
    assert.equal(transaction.location.origin, issuer.slice(0, -1));
    assert.equal(params.get('client_id'), client);
    assert.equal(params.get('connection'), 'Username-Password-Authentication');
    assert.equal(params.get('redirect_uri'), origin + '/auth/callback');
    assert.equal(params.get('prompt'), 'login');
    assert.equal(params.get('code_challenge_method'), 'S256');
    assert.ok(transaction.transaction);
    for (const key of ['state','nonce','code_challenge']) assert.match(params.get(key), /^[A-Za-z0-9_-]{43}$/);
  }
  for (const key of ['state','nonce','code_challenge'])
    assert.notEqual(first.location.searchParams.get(key), second.location.searchParams.get(key));
  const otherHost = await worker.fetch(new Request('https://other.onesa.eu/auth/switch-account'), testEnv);
  assert.equal(otherHost.status, 404);
  assert.equal((await worker.fetch(new Request(origin + '/auth/switch-account',{method:'POST'}),testEnv)).status,404);
});
test('real RSA-signed approved identity completes PKCE exchange and receives only an encrypted bounded session', async () => {
  const result = await finish();
  assert.equal(result.response.status, 303);
  assert.equal(result.response.headers.get('location'), `${origin}/`);
  const tokenCall = result.calls.find(call => call.url.endsWith('/oauth/token'));
  const body = new URLSearchParams(tokenCall.options.body);
  assert.equal(body.get('grant_type'), 'authorization_code');
  assert.equal(body.get('code'), 'synthetic-one-use-code');
  assert.equal(body.get('redirect_uri'), `${origin}/auth/callback`);
  assert.equal(body.get('client_id'), client);
  assert.equal(body.get('client_secret'), testEnv.INFRASTRUCTURE_AUTH0_CLIENT_SECRET);
  assert.match(body.get('code_verifier'), /^[A-Za-z0-9_-]{43}$/);
  assert.equal(tokenCall.options.redirect, 'manual');
  const session = namedCookie(result.response, SESSION_COOKIE);
  assert.ok(session && !session.includes(result.idToken));
  const seconds = Number(setCookies(result.response).find(x => x.startsWith(SESSION_COOKIE + '=')).match(/Max-Age=(\d+)$/)[1]);
  assert.ok(seconds > 0 && seconds <= 300);
  assert.match(setCookies(result.response).find(x => x.startsWith(TRANSACTION_COOKIE + '=')), /Max-Age=0$/);
  const {payload} = await jwtDecrypt(session.slice(SESSION_COOKIE.length + 1), base64url.decode(testEnv.INFRASTRUCTURE_SESSION_KEY));
  assert.equal(payload.role, 'administrator');
  assert.equal(payload.email_verified, true);
  assert.equal(payload.exp, result.tokenIssuedAt + 300);
  assert.equal(payload.id_token, undefined);
  assert.equal(payload.access_token, undefined);
  assert.equal(payload.email, undefined);
  const home = await worker.fetch(new Request(origin, {headers: {cookie: session}}), testEnv);
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.match(html, /action="\/auth\/logout"/);
  assert.match(html, /name="csrf"/);
  assert.doesNotMatch(html, /synthetic-admin@example|synthetic-opaque-access-token|cloudflareaccess/);
  assert.match(home.headers.get('content-security-policy'), /form-action 'self'/);
});
test('an approved external-email account is admitted and verified customers on either domain are denied', async () => {
  const approved = await finish({claims: {email: 'synthetic-approved@yahoo.com'}});
  assert.equal(approved.response.status, 303);
  const cookie = namedCookie(approved.response, SESSION_COOKIE);
  assert.equal((await worker.fetch(new Request(origin, {headers: {cookie}}), testEnv)).status, 200);
  for (const email of ['synthetic-customer@yahoo.com', 'synthetic-customer@onesa.eu']) {
    const denied = await finish({claims: {email, [ROLE_CLAIM]: 'viewer', [GRANT_CLAIM]: undefined}});
    assert.equal(denied.response.status, 403);
    assert.ok(setCookies(denied.response).every(value => value.endsWith('Max-Age=0')));
  }
});
test('owner is allowed and session never outlives its ID token', async () => {
  const result = await finish({claims: {[ROLE_CLAIM]: 'owner', exp: Math.floor(Date.now() / 1000) + 120}});
  assert.equal(result.response.status, 303);
  const value = setCookies(result.response).find(x => x.startsWith(SESSION_COOKIE + '='));
  const maxAge = Number(value.match(/Max-Age=(\d+)/)[1]);
  assert.ok(maxAge > 0 && maxAge <= 120);
});
test('second-boundary clock changes cannot lengthen transaction or session expiry', async t => {
  const key = base64url.decode(testEnv.INFRASTRUCTURE_SESSION_KEY);
  await t.test('login transaction remains within ten minutes', async () => {
    const login = await withSecondBoundaryClock(begin);
    const {payload} = await jwtDecrypt(login.transaction.slice(TRANSACTION_COOKIE.length + 1), key);
    assert.equal(payload.exp - payload.iat, 600);
  });
  for (const lifetime of [36000, 120]) {
    await t.test(`session is capped by the five-minute grant check and the ${lifetime}-second identity`, async () => {
      const exp = Math.floor(Date.now() / 1000) + lifetime;
      const result = await finish({claims: {exp}, crossSecondBoundaries: true});
      assert.equal(result.response.status, 303);
      const session = namedCookie(result.response, SESSION_COOKIE);
      const {payload} = await jwtDecrypt(session.slice(SESSION_COOKIE.length + 1), key);
      assert.equal(payload.exp, Math.min(result.tokenIssuedAt + 300, exp));
    });
  }
});
test('missing transaction or mismatched state fails before token exchange', async () => {
  for (const options of [{noTransaction: true}, {stateOverride: 'wrong-state'}]) {
    const result = await finish(options);
    assert.equal(result.response.status, 400);
    assert.equal(result.calls.length, 0);
  }
});
test('an answer to a replaced sign-in leaves the newer sign-in and session usable', async () => {
  const older = await begin();
  for (const state of [older.location.searchParams.get('state'), '', 'x'.repeat(43)]) {
    const {response, calls} = await finish({stateOverride: state});
    assert.equal(response.status, 400);
    assert.match(await response.text(), /Sign-in expired/);
    assert.equal(setCookies(response).length, 0, 'neither the newer sign-in nor its session is cleared');
    assert.equal(calls.length, 0);
  }
  const newer = await begin(), state = newer.location.searchParams.get('state');
  const twice = await worker.fetch(new Request(`${origin}/auth/callback?code=x&state=${state}&state=${state}`,
    {headers: {cookie: newer.transaction}}), testEnv);
  assert.equal(twice.status, 400);
  assert.equal((await finish()).response.status, 303);
});
test('identity signature, issuer, audience, nonce, expiry, email and exact role are enforced', async () => {
  const variants = [
    {badSignature: true},
    {claims: {iss: 'https://unexpected.example.invalid/'}},
    {claims: {aud: 'unrelated-client'}},
    {claims: {nonce: 'wrong-nonce'}},
    {claims: {exp: 1}},
    {claims: {email_verified: false}},
    {claims: {email: null}},
    {claims: {email: 'admin'}},
    {claims: {sub: 'google-oauth2|synthetic'}},
    {claims: {[GRANT_CLAIM]: null}},
    {claims: {iat: Math.floor(Date.now()/1000) - 301}},
    {claims: {iat: Math.floor(Date.now()/1000) + 60}},
    {claims: {[ROLE_CLAIM]: 'viewer'}},
    {claims: {[ROLE_CLAIM]: ['administrator']}},
    {claims: {[ROLE_CLAIM]: null}},
  ];
  for (const variant of variants) {
    const result = await finish(variant);
    assert.equal(result.response.status, 403, JSON.stringify(variant));
    assert.ok(setCookies(result.response).every(cookie => /Max-Age=0$/.test(cookie)));
    const html = await result.response.text();
    assert.doesNotMatch(html, /synthetic-one-use-code|synthetic-admin@example|unexpected\.example/);
  }
});
test('provider failures and oversized responses fail closed without exposing their contents', async () => {
  for (const tokenResponse of [
    () => Response.json({error: 'invalid_grant', error_description: 'private-provider-detail'}, {status: 400}),
    () => new Response(null, {status: 302, headers: {location: 'https://attacker.example.invalid'}}),
    () => new Response('x'.repeat(65537), {headers: {'content-type': 'application/json'}}),
  ]) {
    const result = await finish({tokenResponse});
    assert.equal(result.response.status, 403);
    assert.doesNotMatch(await result.response.text(), /private-provider-detail|attacker\.example/);
    assert.equal(result.calls.length, 1);
  }
});
test('tampered, duplicate, expired, future and wrong-type sessions cannot open the dashboard', async () => {
  const now = Math.floor(Date.now() / 1000);
  const variants = [
    `${SESSION_COOKIE}=tampered`,
    `${SESSION_COOKIE}=${await sessionToken()}; ${SESSION_COOKIE}=${await sessionToken()}`,
    ...await Promise.all([{iat: now - 10, exp: now - 1}, {iat: now + 60}, {exp: now + 301}, {exp: now + 14400}, {grant: null}, {sub: 'google-oauth2|synthetic'},
      {kind: 'login'}, {role: 'viewer'}, {email_verified: false}, {aud: 'other-app'}]
      .map(async claims => `${SESSION_COOKIE}=${await sessionToken(claims)}`)),
  ];
  for (const cookie of variants) {
    const response = await worker.fetch(new Request(origin + '/api/status', {headers: {cookie}}), testEnv);
    assert.equal(response.status, 401);
  }
});
test('expired privileges and unrelated SSO cookies protect both entry points before any service check', async () => {
  const now = Math.floor(Date.now() / 1000);
  const old = await sessionToken({iat: now - 301, exp: now - 1});
  for (const cookie of [`${SESSION_COOKIE}=${old}`, 'CF_Authorization=synthetic; auth0=synthetic']) {
    for (const [path, status] of [['/', 303], ['/api/status', 401]]) {
      const result = await worker.fetch(new Request(origin + path, {headers: {
        cookie, 'cf-access-authenticated-user-email': 'admin@onesa.eu', 'x-forwarded-user': 'administrator',
      }}), testEnv);
      assert.equal(result.status, status);
      assert.doesNotMatch(await result.text(), /Runtime &amp; network|services|checksPerformed/);
    }
  }
});
test('logout requires same-origin POST, an authentic session and its CSRF token', async () => {
  const cookie = `${SESSION_COOKIE}=${await sessionToken()}`;
  for (const options of [
    {method: 'PUT'},
    {method: 'POST', headers: {cookie, 'content-type': 'application/x-www-form-urlencoded'}, body: `csrf=${testCsrf}`},
    {method: 'POST', headers: {origin: 'null', cookie, 'content-type': 'application/x-www-form-urlencoded'}, body: `csrf=${testCsrf}`},
    {method: 'POST', headers: {origin: 'https://other.onesa.eu', cookie, 'content-type': 'application/x-www-form-urlencoded'}, body: `csrf=${testCsrf}`},
    {method: 'POST', headers: {origin, cookie, 'content-type': 'application/x-www-form-urlencoded'}, body: 'csrf=wrong'},
    {method: 'POST', headers: {origin, cookie, 'content-type': 'application/x-www-form-urlencoded'}, body: `csrf=${testCsrf}&csrf=${testCsrf}`},
    {method: 'POST', headers: {origin, cookie, 'content-type': 'application/x-www-form-urlencoded'}, body: 'csrf=' + 'x'.repeat(257)},
  ]) {
    const response = await worker.fetch(new Request(origin + '/auth/logout', options), testEnv);
    assert.ok([403, 405].includes(response.status));
    assert.equal(response.headers.get('location'), null);
    assert.equal(setCookies(response).length, 0);
  }
  const response = await worker.fetch(new Request(origin + '/auth/logout', {method: 'POST',
    headers: {origin, cookie, 'content-type': 'application/x-www-form-urlencoded'}, body: `csrf=${testCsrf}`}), testEnv);
  assert.equal(response.status, 303);
  const logout = new URL(response.headers.get('location'));
  assert.equal(logout.href, `${issuer}v2/logout?client_id=${client}&returnTo=${encodeURIComponent(origin + '/signed-out')}`);
  assert.equal(setCookies(response).length, 3);
  assert.ok(setCookies(response).every(cookie => /Max-Age=0$/.test(cookie)));
});

test('opening logout confirms the action without ending a valid session or calling the provider', async () => {
  const cookie = `${SESSION_COOKIE}=${await sessionToken()}`;
  const response = await worker.fetch(new Request(origin + '/auth/logout?returnTo=https://other.invalid', {headers: {cookie}}), testEnv);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('location'), null);
  assert.equal(response.headers.get('referrer-policy'), 'same-origin');
  assert.equal(setCookies(response).length, 0);
  const html = await response.text();
  assert.match(html, /<form method="post" action="\/auth\/logout">/);
  assert.match(html, new RegExp(`name="csrf" value="${testCsrf}"`));
  assert.doesNotMatch(html, /other\.invalid|v2\/logout|http-equiv="refresh"|<script/);
  assert.equal((await worker.fetch(new Request(origin, {headers: {cookie}}), testEnv)).status, 200);
});

test('expired or missing dashboard sessions recover through confirmation without reauthentication', async () => {
  const now = Math.floor(Date.now() / 1000);
  const expired = `${SESSION_COOKIE}=${await sessionToken({iat: now - 301, exp: now - 1})}`;
  for (const cookie of ['', expired, `${SESSION_COOKIE}=tampered`]) {
    const response = await worker.fetch(new Request(origin + '/auth/logout', {method: 'POST',
      headers: {origin, cookie, 'content-type': 'application/x-www-form-urlencoded'}, body: `csrf=${testCsrf}`}), testEnv);
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), '/auth/logout');
    assert.equal(setCookies(response).length, 0, 'a stale form cannot perform logout');
    assert.equal((await worker.fetch(new Request(origin + '/api/status', {headers: {cookie}}), testEnv)).status, 401);
  }
});

test('a bounded logout-only confirmation can clear SSO but cannot grant dashboard access', async () => {
  const confirmation = await call('/auth/logout');
  assert.equal(confirmation.status, 200);
  assert.equal(confirmation.headers.get('location'), null);
  const proof = namedCookie(confirmation, LOGOUT_COOKIE);
  assert.ok(proof);
  assert.equal(setCookies(confirmation).length, 1);
  assert.match(setCookies(confirmation)[0], /; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=600$/);
  const {payload} = await jwtDecrypt(proof.slice(LOGOUT_COOKIE.length + 1), base64url.decode(testEnv.INFRASTRUCTURE_SESSION_KEY));
  assert.equal(payload.kind, 'logout');
  assert.equal(payload.exp - payload.iat, 600);
  assert.equal(payload.sub, undefined);
  assert.equal(payload.role, undefined);
  assert.match(payload.csrf, /^[A-Za-z0-9_-]{43}$/);
  assert.match(await confirmation.text(), new RegExp(`name="csrf" value="${payload.csrf}"`));
  for (const cookie of [proof, proof.replace(LOGOUT_COOKIE + '=', SESSION_COOKIE + '=')]) {
    for (const path of ['/', '/dashboard.js', '/api/status']) {
      const response = await worker.fetch(new Request(origin + path, {headers: {cookie}}), testEnv);
      assert.equal(response.status, path.startsWith('/api/') ? 401 : 303);
    }
  }
  const response = await worker.fetch(new Request(origin + '/auth/logout?returnTo=https://other.invalid', {method: 'POST',
    headers: {origin, cookie: proof, 'content-type': 'application/x-www-form-urlencoded'}, body: `csrf=${payload.csrf}`}), testEnv);
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), `${issuer}v2/logout?client_id=${client}&returnTo=${encodeURIComponent(origin + '/signed-out')}`);
  assert.equal(setCookies(response).length, 3);
  assert.ok(setCookies(response).every(cookie => /Max-Age=0$/.test(cookie)));
});

test('logout confirmation keeps origin, CSRF, cookie-type and expiry boundaries', async () => {
  const confirmation = await call('/auth/logout');
  const proof = namedCookie(confirmation, LOGOUT_COOKIE);
  const {payload} = await jwtDecrypt(proof.slice(LOGOUT_COOKIE.length + 1), base64url.decode(testEnv.INFRASTRUCTURE_SESSION_KEY));
  for (const suppliedOrigin of [null, 'null', 'https://other.onesa.eu']) {
    const headers = {cookie: proof, 'content-type': 'application/x-www-form-urlencoded'};
    if (suppliedOrigin !== null) headers.origin = suppliedOrigin;
    const response = await worker.fetch(new Request(origin + '/auth/logout', {method: 'POST', headers, body: `csrf=${payload.csrf}`}), testEnv);
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('location'), null);
    assert.equal(setCookies(response).length, 0);
  }
  const wrong = await worker.fetch(new Request(origin + '/auth/logout', {method: 'POST',
    headers: {origin, cookie: proof, 'content-type': 'application/x-www-form-urlencoded'}, body: `csrf=${testCsrf}`}), testEnv);
  assert.equal(wrong.status, 303);
  assert.equal(wrong.headers.get('location'), '/auth/logout', 'an old value only asks again');
  assert.equal(setCookies(wrong).length, 0);
  const now = Math.floor(Date.now() / 1000);
  for (const value of ['tampered', await sessionToken(), await sessionToken({kind: 'logout', iat: now - 601, exp: now - 1})]) {
    const response = await worker.fetch(new Request(origin + '/auth/logout', {method: 'POST',
      headers: {origin, cookie: `${LOGOUT_COOKIE}=${value}`, 'content-type': 'application/x-www-form-urlencoded'}, body: `csrf=${testCsrf}`}), testEnv);
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), '/auth/logout');
    assert.equal(setCookies(response).length, 0);
  }
});

test('a current dashboard session takes precedence over a leftover logout-only proof', async () => {
  const confirmation = await call('/auth/logout');
  const proof = namedCookie(confirmation, LOGOUT_COOKIE);
  const {payload} = await jwtDecrypt(proof.slice(LOGOUT_COOKIE.length + 1), base64url.decode(testEnv.INFRASTRUCTURE_SESSION_KEY));
  const cookie = `${SESSION_COOKIE}=${await sessionToken()}; ${proof}`;
  for (const [csrf, signsOut] of [[payload.csrf, false], [testCsrf, true]]) {
    const response = await worker.fetch(new Request(origin + '/auth/logout', {method: 'POST',
      headers: {origin, cookie, 'content-type': 'application/x-www-form-urlencoded'}, body: `csrf=${csrf}`}), testEnv);
    assert.equal(response.status, 303);
    if (!signsOut) {
      assert.equal(response.headers.get('location'), '/auth/logout');
      assert.equal(setCookies(response).length, 0);
    } else assert.match(response.headers.get('location'), /^https:\/\/auth\.onesa\.eu\/v2\/logout\?/);
  }
});

test('only same-origin form pages relax referrer suppression; authorization redirects keep it', async () => {
  for (const path of ['/', '/index.html']) {
    const response = await worker.fetch(await authenticatedRequest(get(path)), testEnv);
    assert.equal(response.headers.get('referrer-policy'), 'same-origin');
  }
  assert.equal((await call('/auth/logout')).headers.get('referrer-policy'), 'same-origin');
  for (const path of ['/auth/login', '/auth/switch-account', '/signed-out'])
    assert.equal((await call(path)).headers.get('referrer-policy'), 'no-referrer');
  const response = await worker.fetch(await authenticatedRequest(get('/dashboard.js')), testEnv);
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
});
