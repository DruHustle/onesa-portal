import * as oauth from 'oauth4webapi';
import { EncryptJWT, jwtDecrypt, base64url } from 'jose';

export const INFRASTRUCTURE_ORIGIN = 'https://it-infrastructure.onesa.eu';
export const AUTH0_ISSUER = 'https://auth.onesa.eu/';
export const INFRASTRUCTURE_CLIENT_ID = 'TD2esCUCjqrcbphJs7Lyo8VWyDuJiiS0';
export const ROLE_CLAIM = 'https://onesa.eu/claims/infrastructure_role';
export const GRANT_CLAIM = 'https://onesa.eu/claims/infrastructure_grant';
export const SESSION_COOKIE = '__Host-onesa_infrastructure';
export const TRANSACTION_COOKIE = '__Host-onesa_infrastructure_login';
export const LOGOUT_COOKIE = '__Host-onesa_infrastructure_logout';
const CALLBACK = `${INFRASTRUCTURE_ORIGIN}/auth/callback`;
// A new code exchange rechecks Onesa's live assignment without forcing another password prompt.
const SESSION_SECONDS = 5 * 60;
const TRANSACTION_SECONDS = 10 * 60;
const COOKIE_AUDIENCE = 'onesa-infrastructure-session';
const AS = Object.freeze({
  issuer: AUTH0_ISSUER,
  authorization_endpoint: `${AUTH0_ISSUER}authorize`,
  token_endpoint: `${AUTH0_ISSUER}oauth/token`,
  jwks_uri: `${AUTH0_ISSUER}.well-known/jwks.json`,
  id_token_signing_alg_values_supported: ['RS256'],
});
const SAFE_HEADERS = Object.freeze({
  'Cache-Control': 'private, no-store, max-age=0',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Strict-Transport-Security': 'max-age=31536000',
  'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' https://auth.onesa.eu; style-src 'unsafe-inline'",
});

function cookie(name, value, seconds) {
  return `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${seconds}`;
}
function clearCookie(name) { return cookie(name, '', 0); }
function readCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  if (header.length > 16384) return null;
  const matches = header.split(';').map(part => part.trim()).filter(part => part.startsWith(`${name}=`));
  if (matches.length !== 1) return null;
  const value = matches[0].slice(name.length + 1);
  return /^[A-Za-z0-9_.-]{1,3800}$/.test(value) ? value : null;
}
function response(body, status, additional = {}) {
  const headers = new Headers(SAFE_HEADERS);
  for (const [name, value] of Object.entries(additional)) headers.set(name, value);
  return new Response(body, { status, headers });
}
function htmlPage(title, detail, status, actions) {
  // Only fixed application strings and a generated CSRF value reach this page.
  // Provider errors, profile data and query parameters are never interpolated.
  return response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Onesa</title><style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:12vh auto;padding:1.5rem;color:#16312b;background:#f5faf8}h1{font-size:1.8rem}p{line-height:1.6}a{display:inline-block;color:#075d48;font-weight:700;padding:.8rem 0}button{font:inherit;font-weight:700;min-height:44px;padding:.65rem 1rem;border:1px solid #075d48;border-radius:.5rem;background:#075d48;color:#fff;cursor:pointer}a:focus-visible,button:focus-visible{outline:3px solid #078a8c;outline-offset:3px}@media(prefers-color-scheme:dark){body{color:#e8f6f2;background:#081417}a{color:#7decc1}}</style></head><body><main><h1>${title}</h1><p>${detail}</p>${actions}</main></body></html>`, status, {'Content-Type': 'text/html; charset=utf-8'});
}
function page(title, detail, status, switchAccount = false) {
  const alternate = switchAccount ? '<p><a href="/auth/switch-account">Use another Onesa account</a></p>' : '';
  return htmlPage(title, detail, status, `<a href="/auth/login">Sign in</a>${alternate}`);
}
function redirect(location, cookies = []) {
  const result = response(null, 303, {Location: location});
  for (const value of cookies) result.headers.append('Set-Cookie', value);
  return result;
}
function configuration(env) {
  if (env?.INFRASTRUCTURE_AUTH0_CLIENT_ID !== INFRASTRUCTURE_CLIENT_ID ||
      typeof env.INFRASTRUCTURE_AUTH0_CLIENT_SECRET !== 'string' ||
      env.INFRASTRUCTURE_AUTH0_CLIENT_SECRET.length < 32 ||
      !/^[A-Za-z0-9_-]{43}$/.test(env.INFRASTRUCTURE_SESSION_KEY || '')) throw new Error('configuration');
  const key = base64url.decode(env.INFRASTRUCTURE_SESSION_KEY);
  if (key.length !== 32 || base64url.encode(key) !== env.INFRASTRUCTURE_SESSION_KEY) throw new Error('configuration');
  return {key, client: {client_id: INFRASTRUCTURE_CLIENT_ID, id_token_signed_response_alg: 'RS256'},
    clientAuth: oauth.ClientSecretPost(env.INFRASTRUCTURE_AUTH0_CLIENT_SECRET)};
}
async function seal(payload, key, type, seconds, now = Math.floor(Date.now() / 1000)) {
  return new EncryptJWT({...payload, kind: type})
    .setProtectedHeader({alg: 'dir', enc: 'A256GCM', typ: 'JWT'})
    .setIssuer(INFRASTRUCTURE_ORIGIN).setAudience(COOKIE_AUDIENCE)
    .setIssuedAt(now).setExpirationTime(now + seconds).encrypt(key);
}
async function unseal(value, key, type, lifetime) {
  if (!value) return null;
  try {
    const {payload} = await jwtDecrypt(value, key, {issuer: INFRASTRUCTURE_ORIGIN,
      audience: COOKIE_AUDIENCE, keyManagementAlgorithms: ['dir'],
      contentEncryptionAlgorithms: ['A256GCM'], typ: 'JWT', maxTokenAge: `${lifetime}s`, clockTolerance: 0});
    if (payload.kind !== type || !Number.isInteger(payload.iat) || !Number.isInteger(payload.exp) ||
        payload.exp - payload.iat > lifetime || payload.iat > Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch { return null; }
}
function validSession(session) {
  return session && typeof session.sub === 'string' && /^auth0\|[A-Za-z0-9_-]{1,128}$/.test(session.sub) &&
    session.grant === 'assigned' &&
    session.email_verified === true && ['administrator', 'owner'].includes(session.role) &&
    typeof session.csrf === 'string' && /^[A-Za-z0-9_-]{43}$/.test(session.csrf);
}
async function boundedFetch(url, options) {
  // Static metadata controls all destinations. Never follow a token/JWKS redirect.
  if (![AS.token_endpoint, AS.jwks_uri].includes(String(url))) throw new Error('provider_destination');
  const result = await fetch(url, {...options, redirect: 'manual', signal: AbortSignal.timeout(8000)});
  if (!result.body) return result;
  const reader = result.body.getReader();
  let size = 0;
  const chunks = [];
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 65536) throw new Error('provider_response_size');
      chunks.push(value);
    }
  } finally { try { await reader.cancel(); } catch {} reader.releaseLock(); }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.length; }
  return new Response(body, {status: result.status, statusText: result.statusText, headers: result.headers});
}
async function startLogin(config, switchAccount = false) {
  const state = oauth.generateRandomState(), nonce = oauth.generateRandomNonce();
  const verifier = oauth.generateRandomCodeVerifier();
  const authorization = new URL(AS.authorization_endpoint);
  authorization.search = new URLSearchParams({client_id: config.client.client_id,
    // The callback-scoped Identity Action accepts database logins only.
    connection: 'Username-Password-Authentication',
    redirect_uri: CALLBACK, response_type: 'code', scope: 'openid email profile',
    state, nonce, code_challenge: await oauth.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256'}).toString();
  if (switchAccount) authorization.searchParams.set('prompt', 'login');
  const transaction = await seal({state, nonce, verifier}, config.key, 'login', TRANSACTION_SECONDS);
  return redirect(authorization.href, [cookie(TRANSACTION_COOKIE, transaction, TRANSACTION_SECONDS)]);
}
async function finishLogin(request, config) {
  const transaction = await unseal(readCookie(request, TRANSACTION_COOKIE), config.key, 'login', TRANSACTION_SECONDS);
  const clear = clearCookie(TRANSACTION_COOKIE);
  const states = new URL(request.url).searchParams.getAll('state');
  const expired = () => page('Sign-in expired', 'Start a new sign-in to continue to IT Infrastructure.', 400);
  let result;
  if (typeof transaction?.state === 'string' && !(states.length === 1 && await sameValue(transaction.state, states[0], config.key))) {
    // Tabs share one login cookie, and an open page renews itself, so another tab
    // may have started a newer sign-in. Refuse this answer without touching that
    // sign-in or a session it already created.
    return expired();
  }
  if (!transaction || !['state', 'nonce', 'verifier'].every(name =>
    typeof transaction[name] === 'string' && /^[A-Za-z0-9_-]{43}$/.test(transaction[name]))) {
    result = expired();
  } else {
    try {
      const parameters = oauth.validateAuthResponse(AS, config.client, new URL(request.url), transaction.state);
      const tokenResponse = await oauth.authorizationCodeGrantRequest(AS, config.client, config.clientAuth,
        parameters, CALLBACK, transaction.verifier, {[oauth.customFetch]: boundedFetch});
      const tokens = await oauth.processAuthorizationCodeResponse(AS, config.client, tokenResponse,
        {expectedNonce: transaction.nonce, requireIdToken: true});
      await oauth.validateApplicationLevelSignature(AS, tokenResponse, {[oauth.customFetch]: boundedFetch});
      const claims = oauth.getValidatedIdTokenClaims(tokens);
      const role = claims?.[ROLE_CLAIM];
      if (!claims || claims.email_verified !== true || typeof claims.email !== 'string' || claims.email.length > 254 ||
          !/^[^\s@\x00-\x1f\x7f]+@[^\s@\x00-\x1f\x7f]+\.[^\s@\x00-\x1f\x7f]+$/.test(claims.email) ||
          typeof claims.sub !== 'string' || !/^auth0\|[A-Za-z0-9_-]{1,128}$/.test(claims.sub) ||
          claims[GRANT_CLAIM] !== 'assigned' ||
          !['administrator', 'owner'].includes(role)) throw new Error('not_authorized');
      const now = Math.floor(Date.now() / 1000);
      if (!Number.isSafeInteger(claims.iat) || claims.iat > now) throw new Error('invalid_token_age');
      const seconds = Math.min(claims.iat + SESSION_SECONDS, claims.exp) - now;
      if (!Number.isInteger(seconds) || seconds <= 0) throw new Error('expired_identity');
      const session = await seal({sub: claims.sub, email_verified: true, role, grant: 'assigned', csrf: oauth.generateRandomState()},
        config.key, 'session', seconds, now);
      result = redirect(`${INFRASTRUCTURE_ORIGIN}/`, [cookie(SESSION_COOKIE, session, seconds)]);
    } catch {
      // No provider body, credentials, authorization code, profile or callback query in logs/HTML.
      result = page('Unable to sign in', 'Your account could not be authorized for IT Infrastructure. Start a new sign-in or contact your Onesa administrator.', 403, true);
      result.headers.append('Set-Cookie', clearCookie(SESSION_COOKIE));
    }
  }
  result.headers.append('Set-Cookie', clear);
  return result;
}
async function sameValue(expected, supplied, key) {
  const hmac = await crypto.subtle.importKey('raw', key, {name: 'HMAC', hash: 'SHA-256'}, false, ['sign', 'verify']);
  const encoder = new TextEncoder();
  const signature = await crypto.subtle.sign('HMAC', hmac, encoder.encode(expected));
  return crypto.subtle.verify('HMAC', hmac, signature, encoder.encode(supplied));
}
function logoutDenied() {
  return htmlPage('Sign-out could not be completed', 'Open the sign-out page to try again.', 403,
    '<a href="/auth/logout">Open sign-out page</a><p><a href="/">Return to dashboard</a></p>');
}
async function confirmSignOut(config, session) {
  const csrf = validSession(session) ? session.csrf : oauth.generateRandomState();
  const result = htmlPage('Sign out of IT Infrastructure?', 'End your Onesa sign-in session in this browser.', 200,
    `<form method="post" action="/auth/logout"><input type="hidden" name="csrf" value="${csrf}"><button type="submit">Sign out</button></form><p><a href="/">Return to dashboard</a></p>`);
  // no-referrer makes a real browser's form POST use Origin: null. Keep the
  // exact Origin check, and send a referrer only to this same application origin.
  result.headers.set('Referrer-Policy', 'same-origin');
  if (!validSession(session)) {
    // A logout-only proof lets an expired dashboard end provider SSO without
    // signing in again. It cannot authorize dashboard or status access.
    const transaction = await seal({csrf}, config.key, 'logout', TRANSACTION_SECONDS);
    result.headers.append('Set-Cookie', cookie(LOGOUT_COOKIE, transaction, TRANSACTION_SECONDS));
  }
  return result;
}
async function signOut(request, config, session) {
  if (request.headers.get('origin') !== INFRASTRUCTURE_ORIGIN ||
      !/^application\/x-www-form-urlencoded(?:;|$)/i.test(request.headers.get('content-type') || '')) return logoutDenied();
  const reader = request.body?.getReader();
  if (!reader) return logoutDenied();
  const chunks = []; let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 256) return logoutDenied();
      chunks.push(value);
    }
  } finally { try { await reader.cancel(); } catch {} reader.releaseLock(); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  const form = new URLSearchParams(new TextDecoder().decode(bytes));
  const supplied = form.get('csrf') || '';
  if (form.getAll('csrf').length !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(supplied)) return logoutDenied();
  const transaction = validSession(session) ? null
    : await unseal(readCookie(request, LOGOUT_COOKIE), config.key, 'logout', TRANSACTION_SECONDS);
  const expected = validSession(session) ? session.csrf : transaction?.csrf;
  // A stale form prepares a new confirmation only. It never signs the user out
  // using an expired, missing or tampered authorization session as proof.
  // A page opened before another tab renewed the sign-in also holds an old value.
  if (typeof expected !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(expected) ||
      !await sameValue(expected, supplied, config.key)) return redirect('/auth/logout');
  const logout = new URL('v2/logout', AUTH0_ISSUER);
  logout.search = new URLSearchParams({client_id: config.client.client_id,
    returnTo: `${INFRASTRUCTURE_ORIGIN}/signed-out`}).toString();
  return redirect(logout.href, [clearCookie(SESSION_COOKIE), clearCookie(TRANSACTION_COOKIE), clearCookie(LOGOUT_COOKIE)]);
}

export async function authorizeInfrastructureRequest(request, env) {
  const url = new URL(request.url);
  if (url.origin !== INFRASTRUCTURE_ORIGIN) return {response: response('Not found', 404)};
  if ((url.pathname === '/favicon.svg' || url.pathname === '/robots.txt') &&
      ['GET', 'HEAD'].includes(request.method)) return {session: null};
  let config;
  try { config = configuration(env); }
  catch { return {response: page('Sign-in unavailable', 'IT Infrastructure sign-in is temporarily unavailable. Please try again later.', 503)}; }
  if (url.pathname === '/signed-out' && request.method === 'GET')
    return {response: page('Signed out', 'You have signed out of IT Infrastructure.', 200)};
  if (url.pathname === '/auth/login' && request.method === 'GET') return {response: await startLogin(config)};
  if (url.pathname === '/auth/switch-account' && request.method === 'GET') return {response: await startLogin(config, true)};
  if (url.pathname === '/auth/callback' && request.method === 'GET') return {response: await finishLogin(request, config)};
  const session = await unseal(readCookie(request, SESSION_COOKIE), config.key, 'session', SESSION_SECONDS);
  if (url.pathname === '/auth/logout') {
    if (request.method === 'GET') return {response: await confirmSignOut(config, session)};
    if (request.method !== 'POST') return {response: response('Method not allowed', 405, {Allow: 'GET, POST'})};
    return {response: await signOut(request, config, session)};
  }
  if (url.pathname.startsWith('/auth/')) return {response: response('Not found', 404)};
  if (!['GET', 'HEAD'].includes(request.method)) return {response: response('Method not allowed', 405, {Allow: 'GET, HEAD'})};
  if (!validSession(session)) {
    if (url.pathname.startsWith('/api/')) return {response: response('{"error":"sign_in_required"}', 401,
      {'Content-Type': 'application/json; charset=utf-8'})};
    return {response: redirect('/auth/login', [clearCookie(SESSION_COOKIE)])};
  }
  return {session};
}

export function addSignOutForm(html, session) {
  if (!validSession(session)) throw new Error('session_required');
  const form = `<form method="post" action="/auth/logout"><input type="hidden" name="csrf" value="${session.csrf}"><button type="submit" class="small-button">Sign out</button></form>`;
  return html.replace('<span class="private">OWNER ACCESS</span>', `<span class="private">ADMINISTRATOR</span>${form}`);
}
