import { authorizeInfrastructureRequest, addSignOutForm } from './infrastructure-auth.mjs';
import { renderPage, DASHBOARD_JS, ICON } from './it-infrastructure-page.mjs';

// Where to look when a check fails. The products run in Docker on the Oracle
// server; the Kubernetes cluster that Portainer manages does not contain them.
const SERVER = {label: 'Server', url: 'https://cloud.oracle.com/compute/instances?region=eu-frankfurt-1'};
const website = project => ({label: 'Website', url: `https://vercel.com/druhustles-projects/${project}`});

// `health` must return HTTP 200 and JSON containing `expect`. `covers` says what
// that answer covers in the product's own code, and must not claim more. The page
// lists it for every service in every state, so it never says that a check passed.
// Use the host people open, so that a broken website is not hidden behind a healthy
// server.
export const MONITORS = [
  {name: 'Company Portal', url: 'https://portal.onesa.eu', health: 'https://portal.onesa.eu/api/v1/ready',
    expect: {status: 'ready'}, covers: 'The service and its database.', links: [SERVER]},
  {name: 'Onesa Account', url: 'https://account.onesa.eu', health: 'https://account.onesa.eu/readyz',
    expect: {service: 'onesa-identity', ready: true}, covers: 'The service and its database.',
    links: [SERVER, {label: 'Auth0', url: 'https://manage.auth0.com/dashboard/eu/onesa/'}]},
  {name: 'Onesa AI', url: 'https://platform.onesa.eu', health: 'https://platform.onesa.eu/ready',
    expect: {status: 'ready'}, covers: 'The service, its database and the AI provider.', links: [SERVER, website('onesa-ai-platform')]},
  {name: 'Onesa Farmer', url: 'https://farmer.onesa.eu', health: 'https://farmer.onesa.eu/ready',
    expect: {status: 'ok'}, covers: 'The service and its database.', links: [SERVER, website('smart-farmer')]},
  {name: 'Onesa Factory', url: 'https://factory.onesa.eu', health: 'https://factory.onesa.eu/health/ready',
    expect: {status: 'ready'}, covers: 'The service and its database.', links: [SERVER, website('smart-factory')]},
  {name: 'Onesa Logistics', url: 'https://logistics.onesa.eu', health: 'https://logistics.onesa.eu/ready',
    expect: {status: 'ready'}, covers: 'All three of its services.', links: [SERVER, website('smart-logistics')]},
  {name: 'Onesa Mobile', url: 'https://mobile.onesa.eu', health: 'https://mobile.onesa.eu/api/healthz',
    expect: {status: 'ok'}, label: 'Running', covers: 'The service. It does not report on its database.',
    links: [SERVER, website('onesa-mobile')]},
  // The bundle list comes from the database, through the customer website. Card
  // payment confirmations arrive at the second address, whose answer is a fixed text.
  {name: 'PasoFi', url: 'https://pasofi.mobile.onesa.eu', health: 'https://pasofi.mobile.onesa.eu/api/bundles',
    expect: {candidate: false}, capabilities: 'https://pasofi.mobile.onesa.eu/api/capabilities',
    second: {health: 'https://api.pasofi.mobile.onesa.eu/health/live', expect: {status: 'ok', service: 'gateway'},
      failed: 'Problem at the address that receives card payment confirmations.'},
    covers: 'The customer website, the database, the address that receives card payment confirmations, and whether sales, vouchers and Wi-Fi access are switched on. Real purchases are not tested.',
    links: [SERVER, website('pasofi')]},
  {name: 'Onesa Robot', url: 'https://robot.onesa.eu', health: 'https://robot.onesa.eu/api/v1/ready',
    expect: {status: 'ready'}, covers: 'The simulator and its stored data.', links: [SERVER, website('onesa-robot')]},
  {name: 'Onesa Drone', url: 'https://drone.onesa.eu', health: 'https://drone.onesa.eu/api/v1/ready',
    expect: {status: 'ready'}, covers: 'The simulator and its database.', links: [SERVER, website('onesa-drone')]},
  {name: 'Internal docs', url: 'https://docs.internal.onesa.eu', health: 'https://docs.internal.onesa.eu/readyz',
    expect: {service: 'internal-documents', ready: true}, covers: 'The service and its document store.', links: [SERVER]},
  {name: 'Public docs', url: 'https://docs.onesa.eu', health: 'https://docs.onesa.eu/generated/provenance.json',
    expect: {classification: 'public'}, label: 'Online', covers: 'Whether the published edition is online.',
    links: [{label: 'Cloudflare', url: 'https://dash.cloudflare.com/ffe41f6678793e8dcc7f4a1c2f5e60d8/workers-and-pages'}]},
  {name: 'Onesa website', url: 'https://onesa.eu', health: 'https://onesa.eu',
    webPage: true, label: 'Online', covers: 'Whether the home page loads.', links: [website('onesa-company-portal')]},
  {name: 'Portainer', url: 'https://portainer.onesa.eu', health: 'https://portainer.onesa.eu', gated: true,
    covers: 'Only whether the Cloudflare sign-in in front of it answers. Open it to see its health.', links: [SERVER]},
];

const TIMEOUT_MS = 4500;
const MAX_BODY_BYTES = 16384;
// A Worker may wait on six connections at once. Queueing here starts each
// timeout with its own request, not while the request waits for a free slot.
const MAX_CONNECTIONS = 6;
const REDIRECT_OR_SIGN_IN = code => (code >= 300 && code < 400) || code === 401 || code === 403;

const contentType = response => response.headers.get('content-type') || '';
async function readJson(response) {
  if (!/^application\/json(?:;|$)/i.test(contentType(response)) || !response.body) return null;
  const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', {fatal: true});
  let size = 0, text = '';
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) return null;
      text += decoder.decode(value, {stream: true});
    }
    const body = JSON.parse(text + decoder.decode());
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } finally { try { await reader.cancel(); } catch {} reader.releaseLock(); }
}

function connectionLimit(max) {
  let free = max;
  const waiting = [];
  return async task => {
    if (free > 0) free--; else await new Promise(resolve => waiting.push(resolve));
    try { return await task(); }
    finally { const next = waiting.shift(); if (next) next(); else free++; }
  };
}
// The remote body is only compared, never returned: it must not reach the page.
async function ask(url) {
  let code = null;
  try {
    const response = await fetch(url, {method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {'User-Agent': 'Onesa-Infrastructure-Monitor/1.0', Accept: 'application/json, text/html;q=0.5'}});
    code = response.status;
    const html = /^text\/html(?:;|$)/i.test(contentType(response));
    const body = code === 200 ? await readJson(response) : null;
    try { await response.body?.cancel(); } catch {}
    return {code, html, body};
  } catch (error) {
    if (['TimeoutError', 'AbortError'].includes(String(error?.name))) return {code, failure: 'timeout'};
    // Bytes that are not valid UTF-8 or JSON are a wrong answer, not a network failure.
    return code === null ? {code, failure: 'network'} : {code, html: false, body: null};
  }
}

// One slow or failed answer is not an outage, so ask again before reporting one.
async function askAgain(url) {
  const answer = await ask(url);
  return answer.failure || answer.code >= 500 ? ask(url) : answer;
}
const matches = (body, expect) => Boolean(body) && Object.entries(expect || {}).every(([key, value]) => body[key] === value);

function unhealthy({code, failure}) {
  if (failure === 'timeout') return {state: 'bad', label: 'Timed out', detail: `No answer within ${TIMEOUT_MS / 1000} seconds.`};
  if (failure) return {state: 'bad', label: 'Unreachable', detail: 'The address could not be reached.'};
  if (code >= 500) return {state: 'bad', label: 'Not ready', detail: `The service reports a problem (HTTP ${code}).`};
  if (code === 404) return {state: 'bad', label: 'Not found', detail: 'The health address is missing (HTTP 404).'};
  if (REDIRECT_OR_SIGN_IN(code)) return {state: 'unknown', label: 'Unclear', detail: `The request was redirected or refused before the service could be checked (HTTP ${code}).`};
  if (code !== 200) return {state: 'bad', label: 'Failed', detail: `Unexpected answer (HTTP ${code}).`};
  return null;
}
// Switched-off sales are a real outage for customers. Switched-on flags say only
// that: they never prove a payment, RADIUS or a customer's connection.
function salesState({code, body}) {
  if (code !== 200 || !body || typeof body.demo !== 'boolean' || typeof body.paymentMode !== 'string' ||
      !['paymentCheckout', 'networkAccess', 'vouchers'].every(flag => typeof body[flag] === 'boolean')) return 'unknown';
  if (['disabled', 'sandbox'].includes(body.paymentMode) || body.demo ||
      !body.paymentCheckout || !body.networkAccess || !body.vouchers) return 'off';
  return body.paymentMode === 'production' ? 'on' : 'unknown';
}
const URGENCY = ['bad', 'unknown', 'ok', 'gated'];
const byUrgency = (a, b) => URGENCY.indexOf(a.state) - URGENCY.indexOf(b.state);

// Each of these returns null when its answer is fine.
function healthProblem(item, answer) {
  const problem = unhealthy(answer);
  if (problem) return problem;
  if (item.webPage ? answer.html : matches(answer.body, item.expect)) return null;
  return {state: 'bad', label: 'Wrong answer', detail: 'The health address did not return the expected answer.'};
}
function secondProblem({failed, expect}, answer) {
  const problem = healthProblem({expect}, answer);
  return problem && {...problem, detail: `${failed} ${problem.detail}`};
}
function salesProblem(answer) {
  const problem = unhealthy(answer);
  if (problem) return {...problem, detail: `The sales settings could not be read. ${problem.detail}`};
  const sales = salesState(answer);
  if (sales === 'off') return {state: 'bad', label: 'Sales switched off', detail: 'Checkout, vouchers or Wi-Fi access is switched off, so customers cannot be served.'};
  if (sales === 'unknown') return {state: 'unknown', label: 'Sales unclear', detail: 'Whether sales are switched on could not be read from the answer.'};
  return null;
}
async function inspect(item, limited) {
  const [health, second, sales] = await Promise.all([item.health, item.second?.health, item.capabilities]
    .map(url => url ? limited(() => askAgain(url)) : null));
  if (item.gated) {
    if (!health.failure && REDIRECT_OR_SIGN_IN(health.code))
      return {code: health.code, state: 'gated', label: 'Not checkable'};
    return {code: health.code, ...(unhealthy(health) ??
      {state: 'unknown', label: 'Unclear', detail: 'It answered without asking for sign-in. Check its access settings.'})};
  }
  const problems = [[health, healthProblem(item, health)], second && [second, secondProblem(item.second, second)],
    sales && [sales, salesProblem(sales)]].filter(entry => entry?.[1]).map(([{code}, problem]) => ({code, ...problem}));
  // The most serious problem is shown; of equals, the first check in this order.
  return problems.sort(byUrgency)[0] ?? {code: health.code, state: 'ok', label: item.label || 'Working'};
}
async function status() {
  const limited = connectionLimit(MAX_CONNECTIONS);
  const services = await Promise.all(MONITORS.map(async item => {
    const {code, ...result} = await inspect(item, limited);
    return {name: item.name, url: item.url, links: item.links, ...result, status: code};
  }));
  services.sort(byUrgency);
  return {checkedAt: new Date().toISOString(), scope: 'public_health_addresses', services};
}

const HEADERS = {
  'Cache-Control': 'private, no-store, max-age=0',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Strict-Transport-Security': 'max-age=31536000',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Content-Security-Policy': "default-src 'none'; base-uri 'none'; form-action 'self' https://auth.onesa.eu; frame-ancestors 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; img-src 'self' data:; upgrade-insecure-requests",
};
const PAGE = renderPage(MONITORS);
export default {async fetch(request, env) {
  const authorization = await authorizeInfrastructureRequest(request, env);
  if (authorization.response) return authorization.response;
  const {method} = request, path = new URL(request.url).pathname, headers = new Headers(HEADERS);
  if (method !== 'GET' && method !== 'HEAD') {
    headers.set('Allow', 'GET, HEAD');
    return new Response(null, {status: 405, headers});
  }
  const send = (type, body, code = 200) => {
    headers.set('Content-Type', `${type}; charset=utf-8`);
    return new Response(method === 'HEAD' ? null : body, {status: code, headers});
  };
  if (path === '/' || path === '/index.html') {
    // The sign-out form needs its exact Origin; see BUILD_AND_TEST.md.
    headers.set('Referrer-Policy', 'same-origin');
    return send('text/html', addSignOutForm(PAGE, authorization.session));
  }
  if (path === '/dashboard.js') return send('text/javascript', DASHBOARD_JS);
  if (path === '/favicon.svg') return send('image/svg+xml', ICON);
  if (path === '/robots.txt') return send('text/plain', 'User-agent: *\nDisallow: /\n');
  if (path === '/api/status') return send('application/json', JSON.stringify(await status()));
  return send('text/plain', 'Not found', 404);
}};
