// Synthetic, local-only credentials. No external provider is called by these fixtures.
import { EncryptJWT, base64url } from 'jose';
import { INFRASTRUCTURE_CLIENT_ID, INFRASTRUCTURE_ORIGIN, SESSION_COOKIE } from './infrastructure-auth.mjs';

export const testEnv = Object.freeze({
  INFRASTRUCTURE_AUTH0_CLIENT_ID: INFRASTRUCTURE_CLIENT_ID,
  INFRASTRUCTURE_AUTH0_CLIENT_SECRET: 'synthetic-test-client-secret-not-a-live-credential',
  INFRASTRUCTURE_SESSION_KEY: base64url.encode(new Uint8Array(32).fill(42)),
});
export const testCsrf = base64url.encode(new Uint8Array(32).fill(14));

export async function sessionToken(overrides = {}, env = testEnv) {
  const now = Math.floor(Date.now() / 1000);
  return new EncryptJWT({sub: 'auth0|synthetic-admin', role: 'administrator', email_verified: true, grant: 'assigned',
    csrf: testCsrf, kind: 'session', iat: now, exp: now + 300, iss: INFRASTRUCTURE_ORIGIN,
    aud: 'onesa-infrastructure-session', ...overrides})
    .setProtectedHeader({alg: 'dir', enc: 'A256GCM', typ: 'JWT'})
    .encrypt(base64url.decode(env.INFRASTRUCTURE_SESSION_KEY));
}

export async function authenticatedRequest(request, overrides = {}) {
  const headers = new Headers(request.headers);
  headers.set('cookie', `${SESSION_COOKIE}=${await sessionToken(overrides)}`);
  return new Request(request, {headers});
}
