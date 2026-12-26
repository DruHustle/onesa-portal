import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Script, createContext } from 'node:vm';
import deployment, { MONITORS } from './it-infrastructure-worker.mjs';
import { authenticatedRequest, testEnv } from './test-fixtures.mjs';

const base = 'https://it-infrastructure.onesa.eu';
const get = async path => deployment.fetch(await authenticatedRequest(new Request(base + path)), testEnv);
const capabilities = {demo: false, paymentMode: 'production', paymentCheckout: true, vouchers: true, networkAccess: true};
const page = (status = 200) => new Response('<html>home</html>', {status, headers: {'content-type': 'text/html; charset=utf-8'}});
const signIn = () => new Response(null, {status: 302, headers: {location: 'https://auth.onesa.eu/authorize'}});

// What each address answers when everything works; tests override single addresses.
function healthy(url) {
  if (url.endsWith('/api/capabilities')) return Response.json(capabilities);
  const item = MONITORS.find(x => x.health === url);
  assert.ok(item, 'unexpected address ' + url);
  if (item.gated) return signIn();
  return item.webPage ? page() : Response.json({...item.expect, extra: 'private-detail'});
}
async function check(answer = healthy) {
  const previous = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({url: String(url), options});
    return (await answer(String(url))) ?? healthy(String(url));
  };
  try {
    const response = await get('/api/status');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store, max-age=0');
    const text = await response.text(), result = JSON.parse(text);
    return {...result, text, calls, by: Object.fromEntries(result.services.map(x => [x.name, x]))};
  } finally { globalThis.fetch = previous; }
}
const only = (name, make) => url => url === MONITORS.find(x => x.name === name).health ? make() : undefined;
const products = MONITORS.filter(x => !x.gated).map(x => x.name);

test('every product is checked at its own health address, once, without following redirects', async () => {
  const result = await check();
  assert.deepEqual(products, ['Company Portal', 'Onesa Account', 'Onesa AI', 'Onesa Farmer', 'Onesa Factory',
    'Onesa Logistics', 'Onesa Mobile', 'PasoFi', 'Onesa Robot', 'Onesa Drone', 'Internal docs',
    'Public docs', 'Onesa website']);
  assert.ok(products.every(name => result.by[name].state === 'ok'), result.text);
  assert.equal(result.calls.length, MONITORS.length + 1, 'one request each, plus the PasoFi sales flags');
  assert.equal(new Set(result.calls.map(x => x.url)).size, result.calls.length);
  assert.ok(result.calls.every(x => x.options.redirect === 'manual' && x.options.signal instanceof AbortSignal));
  for (const item of MONITORS.filter(x => !x.webPage && !x.gated)) {
    assert.ok(Object.keys(item.expect).length > 0, item.name);
    assert.notEqual(new URL(item.health).pathname, '/', item.name + ' must not rely on a home page');
  }
  assert.doesNotMatch(result.text, /private-detail/, 'remote answers never reach the page');
});

test('a home page, sign-in page or empty answer never passes as health', async () => {
  for (const make of [() => page(), () => new Response(null, {status: 200}),
    () => new Response(null, {status: 200, headers: {'content-type': 'application/json'}})]) {
    const result = await check(url => MONITORS.find(x => x.health === url)?.webPage ? undefined : make());
    for (const name of products.filter(x => x !== 'Onesa website')) {
      assert.equal(result.by[name].state, 'bad', name);
      assert.equal(result.by[name].label, 'Wrong answer', name);
    }
  }
});

test('malformed, misleading and oversized answers never pass', async () => {
  const account = {service: 'onesa-identity', ready: true};
  const examples = [
    () => Response.json({...account, ready: false}), () => Response.json({...account, ready: 'true'}),
    () => Response.json({...account, service: 'other'}), () => Response.json([account]), () => Response.json(null),
    () => new Response('secret-broken-json', {headers: {'content-type': 'application/json'}}),
    () => new Response(new Uint8Array([0xff, 0xfe]), {headers: {'content-type': 'application/json'}}),
    () => Response.json({...account, padding: 'x'.repeat(20000)}),
    () => new Response(JSON.stringify(account), {headers: {'content-type': 'text/html'}}),
  ];
  for (const make of examples) {
    const result = await check(only('Onesa Account', make));
    assert.equal(result.by['Onesa Account'].state, 'bad');
    assert.equal(result.by['Company Portal'].state, 'ok', 'one bad answer leaves the others alone');
    assert.equal(result.services[0].name, 'Onesa Account', 'problems come first');
    assert.doesNotMatch(result.text, /secret-broken-json/);
  }
});

test('a server error, missing route or lost connection is a problem', async () => {
  for (const [make, label] of [
    [() => Response.json({error: {message: 'private-db-error'}}, {status: 503}), 'Not ready'],
    [() => new Response(null, {status: 404}), 'Not found'],
    [() => new Response(null, {status: 204}), 'Failed'],
    [() => { throw new Error('private-network-error'); }, 'Unreachable'],
    [() => { throw new DOMException('late', 'TimeoutError'); }, 'Timed out'],
  ]) {
    const result = await check(make);
    assert.ok(result.services.every(x => x.state === 'bad' && x.label === label), result.text);
    assert.doesNotMatch(result.text, /private-/);
  }
});

test('a redirect or sign-in is unclear for a product and expected only for Portainer', async () => {
  for (const status of [302, 401, 403]) {
    const result = await check(() => new Response(null, {status}));
    assert.ok(products.every(name => result.by[name].state === 'unknown'), result.text);
    assert.equal(result.by.Portainer.state, 'gated');
    assert.equal(result.services.at(-1).name, 'Portainer');
  }
  assert.equal((await check(only('Portainer', () => page()))).by.Portainer.state, 'unknown',
    'Portainer without a sign-in in front needs attention');
});

test('switched-off PasoFi sales are a problem even though the service answers', async () => {
  for (const change of [{paymentMode: 'disabled'}, {paymentMode: 'sandbox'}, {demo: true},
    {paymentCheckout: false}, {vouchers: false}, {networkAccess: false}]) {
    const result = await check(url => url.endsWith('/api/capabilities') ? Response.json({...capabilities, ...change}) : undefined);
    assert.equal(result.by.PasoFi.state, 'bad', JSON.stringify(change));
    assert.equal(result.by.PasoFi.label, 'Sales switched off');
  }
});

test('unreadable PasoFi sales flags stay unclear, and switched-on flags claim no real purchase', async () => {
  const {vouchers, ...incomplete} = capabilities;
  for (const make of [() => Response.json(incomplete), () => Response.json({...capabilities, paymentCheckout: 'true'}),
    () => Response.json({...capabilities, paymentMode: 'other'}), () => page(), signIn, () => { throw new Error('offline'); }]) {
    const result = await check(url => url.endsWith('/api/capabilities') ? make() : undefined);
    assert.equal(result.by.PasoFi.state, 'unknown');
  }
  assert.match((await check()).by.PasoFi.detail, /Real purchases are not tested/);
  const down = await check(only('PasoFi', () => new Response(null, {status: 502})));
  assert.equal(down.by.PasoFi.label, 'Not ready', 'sales flags never hide a service that is down');
});

test('no more than six connections wait at once, and queued checks still finish', async () => {
  let open = 0, most = 0;
  const result = await check(async () => {
    most = Math.max(most, ++open);
    await new Promise(resolve => setTimeout(resolve, 5));
    open--;
  });
  assert.equal(most, 6);
  assert.equal(result.services.length, MONITORS.length);
});

test('each check links to where that product really runs', async () => {
  const {by} = await check();
  for (const item of MONITORS) for (const link of by[item.name].links) {
    assert.equal(new URL(link.url).protocol, 'https:');
    assert.notEqual(new URL(link.url).hostname, 'portainer.onesa.eu', 'Portainer does not contain the products');
  }
  for (const name of ['Onesa Factory', 'Onesa Logistics', 'PasoFi', 'Onesa Robot', 'Onesa Drone', 'Onesa Mobile'])
    assert.deepEqual(by[name].links.map(x => x.label), ['Server', 'Website'], name);
});

test('the page is private, counts its own consoles and carries the Onesa lockup', async () => {
  const response = await get('/'), html = await response.text();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
  assert.match(html, /<span class="wordmark">onesa<span>UG<\/span><\/span>/);
  assert.match(html, /<span class="private">ADMINISTRATOR<\/span><form method="post" action="\/auth\/logout">/);
  for (const part of html.split('<section class="section"').slice(1))
    assert.equal(Number(part.match(/class="count">(\d+) consoles/)[1]), part.match(/class="tile[ "]/g).length);
  assert.doesNotMatch(html, /Smart (Factory|Logistics|Farmer)|dashboard\.render\.com|undefined|\[object/);
  assert.match(html, /<h3>PasoFi session replays<\/h3>/);
  assert.ok(html.includes('href="https://onesa-ao.sentry.io/explore/replays/?project=4512541030482000"' +
    ' target="_blank" rel="noopener noreferrer" aria-label="Open PasoFi session replays in a new tab"'));
});

test('robots.txt has real line breaks and the icon is the company icon', async () => {
  assert.equal(await (await get('/robots.txt')).text(), 'User-agent: *\nDisallow: /\n');
  const {readFile} = await import('node:fs/promises');
  const icon = await readFile(new URL('../../onesa-portal-frontend/public/brand/icons/v1/onesa-company.svg', import.meta.url), 'utf8');
  assert.equal(await (await get('/favicon.svg')).text(), icon.trim());
});

test('control methods cannot mutate the directory and unknown paths are not found', async () => {
  const post = await deployment.fetch(await authenticatedRequest(new Request(base + '/api/status', {method: 'POST'})), testEnv);
  assert.equal(post.status, 405);
  assert.equal((await get('/missing')).status, 404);
});

// The served browser script once contained a syntax error that left the panel on
// "Loading service checks…" forever, so these tests run the exact served script.
async function openDashboard({answers, visible = true, storage = {}, scrollY = 0}) {
  const response = await get('/dashboard.js');
  assert.match(response.headers.get('content-type'), /^text\/javascript/);
  const element = () => ({innerHTML: '', textContent: '', className: '', disabled: false, listeners: {},
    addEventListener(type, fn) { this.listeners[type] = fn; }});
  const nodes = {'#status-grid': element(), '#status-summary': element(), '#status-time': element(), '#refresh-status': element()};
  const timers = [], visited = [], scrolled = [], queue = [...answers];
  const document = {querySelector: selector => nodes[selector] ?? null, visibilityState: visible ? 'visible' : 'hidden', listeners: {},
    addEventListener(type, fn) { this.listeners[type] = fn; }};
  const context = createContext({document,
    fetch: async () => { const next = queue.length > 1 ? queue.shift() : queue[0]; return typeof next === 'number' ? new Response(null, {status: next}) : Response.json(next); },
    window: {scrollY, scrollTo: position => scrolled.push(position.top)},
    location: {assign: path => visited.push(path)},
    sessionStorage: {getItem: key => storage[key] ?? null, setItem: (key, value) => { storage[key] = value; }, removeItem: key => { delete storage[key]; }},
    setInterval: (fn, ms) => { timers.push(ms); return timers.length; }, Date, String, Number, Error, JSON, Promise});
  new Script(await response.text(), {filename: 'dashboard.js'}).runInContext(context);
  const settle = async () => { for (let i = 0; i < 50 && (i < 5 || nodes['#refresh-status'].disabled); i++) await new Promise(resolve => setImmediate(resolve)); };
  await settle();
  return {nodes, timers, visited, scrolled, storage, document, settle, summary: () => nodes['#status-summary'].textContent};
}
const service = (name, state) => ({name, state, label: 'Label', detail: 'Detail', url: 'https://portal.onesa.eu',
  links: [{label: 'Server', url: 'https://cloud.oracle.com'}]});
const payload = (...services) => ({checkedAt: '2026-12-26T00:00:00.000Z', services});

test('the dashboard says plainly whether anything is wrong', async () => {
  const mixed = await openDashboard({answers: [payload(service('<img src=x onerror=alert(1)>', 'bad'), service('B', 'unknown'),
    service('C', 'ok'), service('D', 'ok'), service('E', 'gated'))]});
  assert.equal(mixed.summary(), '1 problem · 1 unclear · 2 working · 1 not checkable');
  assert.equal(mixed.nodes['#status-summary'].className, 'status-summary bad');
  assert.equal(mixed.nodes['#status-grid'].innerHTML.match(/<article class="status-card /g).length, 5);
  assert.doesNotMatch(mixed.nodes['#status-grid'].innerHTML, /<img/, 'service fields must be HTML-escaped');
  assert.match(mixed.nodes['#status-grid'].innerHTML, /aria-label="Server for C">Server<\/a>/);
  assert.match(mixed.nodes['#status-time'].textContent, /^Checked /);
  assert.deepEqual(mixed.timers, [60000]);
  const calm = await openDashboard({answers: [payload(service('A', 'ok'), service('B', 'gated'))]});
  assert.equal(calm.summary(), 'No problems found · 1 working · 1 not checkable');
  assert.equal(calm.nodes['#status-summary'].className, 'status-summary ok');
});

test('an unavailable status endpoint is reported instead of loading forever', async () => {
  const {nodes, summary} = await openDashboard({answers: [502]});
  assert.equal(summary(), 'Status check unavailable');
  assert.match(nodes['#status-grid'].innerHTML, /Could not load the checks/);
});

test('an open page renews its sign-in once and returns to the same place', async () => {
  const storage = {};
  const expired = await openDashboard({answers: [401], storage, scrollY: 640});
  assert.deepEqual(expired.visited, ['/auth/login']);
  const again = await openDashboard({answers: [401], storage});
  assert.deepEqual(again.visited, [], 'a sign-in that did not hold is offered as a link, not repeated');
  assert.equal(again.summary(), 'Session expired');
  assert.match(again.nodes['#status-grid'].innerHTML, /href="\/auth\/login"/);
  const returned = await openDashboard({answers: [payload(service('A', 'ok'))], storage});
  assert.deepEqual(returned.scrolled, [640]);
  assert.equal(storage['infrastructure-scroll'], undefined);
});

test('a hidden tab waits and renews when it is opened again', async () => {
  const hidden = await openDashboard({answers: [401], visible: false});
  assert.deepEqual(hidden.visited, []);
  assert.match(hidden.summary(), /Paused/);
  hidden.document.visibilityState = 'visible';
  hidden.document.listeners.visibilitychange();
  await hidden.settle();
  assert.deepEqual(hidden.visited, ['/auth/login']);
});
