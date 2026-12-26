import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { INFRASTRUCTURE_ORIGIN, AUTH0_ISSUER, INFRASTRUCTURE_CLIENT_ID,
  SESSION_COOKIE, LOGOUT_COOKIE } from './infrastructure-auth.mjs';
import { testEnv, sessionToken } from './test-fixtures.mjs';

const worker = (await import(process.env.INFRASTRUCTURE_TEST_WORKER || './it-infrastructure-worker.mjs')).default;
const executable = process.env.INFRASTRUCTURE_CHROMIUM_EXECUTABLE || '/usr/bin/chromium';
if (!isAbsolute(executable) || executable.includes('\0')) throw Error('Chromium executable must be an absolute path');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await pause(25);
  }
  throw Error(label);
}

// Chromium's native form submission, cookie jar and redirect handling are the
// behavior under test. CDP only navigates/clicks and observes; it never supplies
// Origin, cookies or form request headers. No browser dependency is installed.
class BrowserPipe {
  constructor(child) {
    this.child = child;
    this.sequence = 0;
    this.pending = new Map();
    this.responses = [];
    this.buffer = '';
    child.stdio[4].setEncoding('utf8');
    child.stdio[4].on('data', chunk => {
      this.buffer += chunk;
      for (;;) {
        const end = this.buffer.indexOf('\0');
        if (end < 0) break;
        const message = JSON.parse(this.buffer.slice(0, end));
        this.buffer = this.buffer.slice(end + 1);
        const waiting = this.pending.get(message.id);
        if (waiting) {
          this.pending.delete(message.id);
          clearTimeout(waiting.timer);
          message.error ? waiting.reject(Error('Browser command failed: ' + message.error.message)) : waiting.resolve(message.result);
        } else if (message.method === 'Network.responseReceived' && message.params.response.url.endsWith('/api/status'))
          this.responses.push({session: message.sessionId, status: message.params.response.status});
      }
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(Error('Browser command timed out: ' + method)); }, 10_000);
      this.pending.set(id, {resolve, reject, timer});
      this.child.stdio[3].write(JSON.stringify({id, method, params, ...(sessionId ? {sessionId} : {})}) + '\0');
    });
  }
  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}, this.session);
    if (result.exceptionDetails) throw Error('Browser fixture evaluation failed');
    return result.result.value;
  }
  navigate(url) { return this.send('Page.navigate', {url}, this.session); }
  close() {
    for (const waiting of this.pending.values()) { clearTimeout(waiting.timer); waiting.reject(Error('Browser closed')); }
    this.pending.clear();
  }
}

test('real browser logout preserves Origin, clears cookies, recovers after session expiry and renews an open page once', {timeout: 60_000}, async t => {
  const profile = await mkdtemp(join(tmpdir(), 'onesa-infrastructure-logout-'));
  let browser, rpc, localOrigin, providerOrigin;
  let providerLogouts = 0, forceOldPolicy = false;
  const posts = [], providerRequests = [];
  const valid = await sessionToken();
  const now = Math.floor(Date.now() / 1000);
  const expired = await sessionToken({iat: now - 301, exp: now - 1});
  const originalFetch = globalThis.fetch;
  // Every Worker-originated monitoring request is a synthetic response.
  globalThis.fetch = async () => Response.json({service: 'synthetic-fixture', ready: false});
  const provider = createServer((request, reply) => {
    const url = new URL(request.url, providerOrigin);
    providerRequests.push({path: url.pathname, referrer: request.headers.referer ?? null});
    if (url.pathname === '/v2/logout') {
      assert.equal(url.searchParams.get('client_id'), INFRASTRUCTURE_CLIENT_ID);
      assert.equal(url.searchParams.get('returnTo'), INFRASTRUCTURE_ORIGIN + '/signed-out');
      providerLogouts++;
      reply.writeHead(303, {location: localOrigin + '/signed-out', 'referrer-policy': 'no-referrer'});
      reply.end();
    } else if (url.pathname === '/authorize') {
      reply.writeHead(200, {'content-type': 'text/html', 'cache-control': 'no-store'});
      // An inline icon avoids Chromium's implicit same-provider favicon request.
      // This fixture observes cross-origin authentication navigations, not provider assets.
      reply.end('<!doctype html><link rel="icon" href="data:,"><h1>Provider sign-in fixture</h1>');
    } else { reply.writeHead(404); reply.end(); }
  });
  const server = createServer(async (request, reply) => {
    try {
      const url = new URL(request.url, localOrigin);
      if (url.pathname === '/fixture/seed' || url.pathname === '/fixture/expire') {
        reply.writeHead(url.pathname === '/fixture/seed' ? 303 : 204, {
          ...(url.pathname === '/fixture/seed' ? {location: '/'} : {}),
          'set-cookie': `${SESSION_COOKIE}=${url.pathname === '/fixture/seed' ? valid : expired}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=300`,
          'cache-control': 'no-store',
        });
        reply.end();
        return;
      }
      const body = [];
      for await (const chunk of request) body.push(chunk);
      const headers = new Headers();
      for (const [name, value] of Object.entries(request.headers)) if (value !== undefined)
        headers.set(name, Array.isArray(value) ? value.join(', ') : value);
      const observedOrigin = headers.get('origin');
      // Only translate the test origin to the fixed application origin. Missing,
      // opaque and foreign Origins remain unchanged and must still be rejected.
      if (observedOrigin === localOrigin) headers.set('origin', INFRASTRUCTURE_ORIGIN);
      const result = await worker.fetch(new Request(INFRASTRUCTURE_ORIGIN + url.pathname + url.search, {
        method: request.method, headers,
        ...(['GET', 'HEAD'].includes(request.method) ? {} : {body: Buffer.concat(body)}),
      }), testEnv);
      if (url.pathname === '/auth/logout' && request.method === 'POST') posts.push({
        origin: observedOrigin, status: result.status, location: result.headers.get('location'),
      });
      const outgoing = Object.fromEntries([...result.headers].filter(([name]) => name !== 'set-cookie'));
      const location = outgoing.location;
      if (location?.startsWith(AUTH0_ISSUER)) outgoing.location = providerOrigin + '/' + location.slice(AUTH0_ISSUER.length);
      else if (location?.startsWith(INFRASTRUCTURE_ORIGIN)) outgoing.location = localOrigin + location.slice(INFRASTRUCTURE_ORIGIN.length);
      // The fixture uses a second loopback origin for the identity provider.
      if (outgoing['content-security-policy']) outgoing['content-security-policy'] = outgoing['content-security-policy'].replaceAll('https://auth.onesa.eu', providerOrigin);
      if (forceOldPolicy && url.pathname === '/') outgoing['referrer-policy'] = 'no-referrer';
      const cookies = result.headers.getSetCookie();
      if (cookies.length) outgoing['set-cookie'] = cookies;
      reply.writeHead(result.status, outgoing);
      reply.end(Buffer.from(await result.arrayBuffer()));
    } catch (error) {
      reply.writeHead(500, {'content-type': 'text/plain'});
      reply.end('Fixture failed');
      t.diagnostic('Loopback request failed: ' + error.message);
    }
  });
  try {
    provider.listen(0, '127.0.0.1'); await once(provider, 'listening');
    providerOrigin = `http://127.0.0.1:${provider.address().port}`;
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    localOrigin = `http://127.0.0.1:${server.address().port}`;
    browser = spawn(executable, ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage',
      '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update',
      '--disable-sync', '--disable-extensions', '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--remote-debugging-pipe', `--user-data-dir=${profile}`, 'about:blank'],
    {stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], detached: true});
    browser.once('error', () => {});
    rpc = new BrowserPipe(browser);
    const version = await rpc.send('Browser.getVersion');
    t.diagnostic(version.product);
    const {targetId} = await rpc.send('Target.createTarget', {url: 'about:blank'});
    rpc.session = (await rpc.send('Target.attachToTarget', {targetId, flatten: true})).sessionId;
    await rpc.send('Page.enable', {}, rpc.session);
    await rpc.send('Runtime.enable', {}, rpc.session);
    const ready = heading => until(() => rpc.evaluate(`Boolean(document.querySelector('h1')) && document.querySelector('h1').textContent === ${JSON.stringify(heading)}`), 'Expected page: ' + heading);
    const dashboard = () => until(() => rpc.evaluate("Boolean(document.querySelector('form[action=\"/auth/logout\"]')) && location.pathname === '/'"), 'Dashboard did not load');
    const signOut = async () => { await rpc.evaluate("document.querySelector('form[action=\"/auth/logout\"] button').click()"); };
    const statusCode = async () => {
      // Check the real cookie jar in a second tab: confirmation and signed-out
      // pages intentionally prohibit fetch through their restrictive CSP.
      const {targetId} = await rpc.send('Target.createTarget', {url: 'about:blank'});
      const {sessionId} = await rpc.send('Target.attachToTarget', {targetId, flatten: true});
      try {
        await rpc.send('Network.enable', {}, sessionId);
        await rpc.send('Page.navigate', {url: localOrigin + '/api/status'}, sessionId);
        await until(() => rpc.responses.some(response => response.session === sessionId), 'Status response was not observed');
        return rpc.responses.find(response => response.session === sessionId).status;
      } finally { await rpc.send('Target.closeTarget', {targetId}); }
    };

    // Reproduce the original failure with a live session and the same served form.
    forceOldPolicy = true;
    await rpc.navigate(localOrigin + '/fixture/seed'); await dashboard();
    await signOut(); await ready('Sign-out could not be completed');
    assert.equal(posts.at(-1).origin, 'null');
    assert.equal(posts.at(-1).status, 403);
    assert.equal(providerLogouts, 0);

    forceOldPolicy = false;
    await rpc.navigate(localOrigin + '/fixture/seed'); await dashboard();
    await signOut(); await ready('Signed out');
    assert.equal(posts.at(-1).origin, localOrigin);
    assert.equal(posts.at(-1).status, 303);
    assert.equal(providerLogouts, 1);
    assert.equal(providerRequests.at(-1).referrer, null, 'cross-origin logout sends no referrer');
    assert.equal(await statusCode(), 401);
    const jar = await rpc.send('Storage.getCookies');
    assert.ok(jar.cookies.every(cookie => ![SESSION_COOKIE, LOGOUT_COOKIE].includes(cookie.name)));
    await rpc.evaluate("document.querySelector('a[href=\"/auth/login\"]').click()");
    await ready('Provider sign-in fixture');

    // A direct GET is a confirmation, with no provider call or authorization.
    await rpc.navigate(localOrigin + '/auth/logout'); await ready('Sign out of IT Infrastructure?');
    assert.equal(providerLogouts, 1);
    assert.equal(await statusCode(), 401);
    await signOut(); await ready('Signed out');
    assert.equal(providerLogouts, 2);

    // The rendered form survives a five-minute session expiring. Its first
    // POST only obtains a fresh confirmation; explicit confirmation ends SSO.
    await rpc.navigate(localOrigin + '/fixture/seed'); await dashboard();
    assert.equal(await rpc.evaluate("fetch('/fixture/expire').then(r => r.status)"), 204);
    assert.equal(await statusCode(), 401);
    await signOut(); await ready('Sign out of IT Infrastructure?');
    assert.equal(posts.at(-1).location, '/auth/logout');
    assert.equal(providerLogouts, 2);
    await signOut(); await ready('Signed out');
    assert.equal(providerLogouts, 3);
    assert.equal(await statusCode(), 401);

    // An open dashboard whose session ran out signs in again by itself, once.
    // If that did not help, it offers the link instead of repeating the redirect.
    const expireThenRefresh = async () => {
      await rpc.navigate(localOrigin + '/fixture/seed'); await dashboard();
      // Closing the second tab above can leave this one hidden, where the page waits by design.
      await rpc.send('Page.bringToFront', {}, rpc.session);
      await until(() => rpc.evaluate("document.visibilityState === 'visible'"), 'Dashboard tab stayed hidden');
      await until(() => rpc.evaluate("Boolean(document.querySelector('#status-time').textContent)"), 'First status check did not finish');
      assert.equal(await rpc.evaluate("fetch('/fixture/expire').then(r => r.status)"), 204);
      await rpc.evaluate("document.querySelector('#refresh-status').click()");
    };
    const signIns = () => providerRequests.filter(request => request.path === '/authorize').length;
    const before = signIns();
    await expireThenRefresh(); await ready('Provider sign-in fixture');
    assert.equal(signIns(), before + 1);
    await expireThenRefresh();
    await until(() => rpc.evaluate("document.querySelector('#status-summary').textContent === 'Session expired'"), 'Expected the sign-in link');
    assert.equal(await rpc.evaluate("Boolean(document.querySelector('#status-grid a[href=\"/auth/login\"]'))"), true);
    assert.equal(signIns(), before + 1, 'automatic sign-in must not loop');

    assert.ok(providerRequests.some(request => request.path === '/authorize'), 'provider sign-in was observed');
    assert.ok(providerRequests.every(request => request.referrer === null),
      'unexpected referrer on provider path(s): ' + providerRequests.filter(request => request.referrer !== null).map(request => request.path).join(', '));
  } finally {
    globalThis.fetch = originalFetch;
    if (rpc) { try { await rpc.send('Browser.close'); } catch {} rpc.close(); }
    if (browser && browser.exitCode === null) { try { process.kill(-browser.pid, 'SIGKILL'); } catch {} }
    await Promise.all([new Promise(resolve => {server.closeAllConnections();server.close(resolve);}),
      new Promise(resolve => {provider.closeAllConnections();provider.close(resolve);})]);
    await rm(profile, {recursive: true, force: true});
  }
});
