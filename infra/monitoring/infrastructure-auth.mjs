import * as oauth from 'oauth4webapi';
import { EncryptJWT, jwtDecrypt, base64url } from 'jose';

export const INFRASTRUCTURE_ORIGIN = 'https://it-infrastructure.onesa.eu';
export const AUTH0_ISSUER = 'https://auth.onesa.eu/';
export const INFRASTRUCTURE_CLIENT_ID = 'TD2esCUCjqrcbphJs7Lyo8VWyDuJiiS0';
export const ROLE_CLAIM = 'https://onesa.eu/claims/infrastructure_role';
export const GRANT_CLAIM = 'https://onesa.eu/claims/infrastructure_grant';
export const SESSION_COOKIE = '__Host-onesa_infrastructure';
export const TRANSACTION_COOKIE = '__Host-onesa_infrastructure_login';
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
function page(title, detail, status, switchAccount = false) {
  const alternate = switchAccount ? '<p><a href="/auth/switch-account">Use another Onesa account</a></p>' : '';
  // Only fixed application strings reach this page, never provider errors or query values.
  return response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Onesa</title><style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:12vh auto;padding:1.5rem;color:#16312b;background:#f5faf8}h1{font-size:1.8rem}p{line-height:1.6}a{display:inline-block;color:#075d48;font-weight:700;padding:.8rem 0}@media(prefers-color-scheme:dark){body{color:#e8f6f2;background:#081417}a{color:#7decc1}}</style></head><body><main><h1>${title}</h1><p>${detail}</p><a href="/auth/login">Sign in</a>${alternate}</main></body></html>`, status, {'Content-Type': 'text/html; charset=utf-8'});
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
  let result;
  if (!transaction || !['state', 'nonce', 'verifier'].every(name =>
    typeof transaction[name] === 'string' && /^[A-Za-z0-9_-]{43}$/.test(transaction[name]))) {
    result = page('Sign-in expired', 'Start a new sign-in to continue to IT Infrastructure.', 400);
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
async function signOut(request, config, session) {
  if (request.headers.get('origin') !== INFRASTRUCTURE_ORIGIN ||
      !/^application\/x-www-form-urlencoded(?:;|$)/i.test(request.headers.get('content-type') || '') ||
      !validSession(session)) return response('Request not allowed', 403);
  const reader = request.body?.getReader();
  if (!reader) return response('Request not allowed', 403);
  const chunks = []; let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 256) return response('Request not allowed', 403);
      chunks.push(value);
    }
  } finally { try { await reader.cancel(); } catch {} reader.releaseLock(); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  const form = new URLSearchParams(new TextDecoder().decode(bytes));
  if (form.getAll('csrf').length !== 1 ||
      !await sameValue(session.csrf, form.get('csrf') || '', config.key)) return response('Request not allowed', 403);
  const logout = new URL('v2/logout', AUTH0_ISSUER);
  logout.search = new URLSearchParams({client_id: config.client.client_id,
    returnTo: `${INFRASTRUCTURE_ORIGIN}/signed-out`}).toString();
  return redirect(logout.href, [clearCookie(SESSION_COOKIE), clearCookie(TRANSACTION_COOKIE)]);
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
    if (request.method !== 'POST') return {response: response('Method not allowed', 405, {Allow: 'POST'})};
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
