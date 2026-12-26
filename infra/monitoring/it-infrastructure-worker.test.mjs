import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Script, createContext } from 'node:vm';
import deployment, { MONITORS } from './it-infrastructure-worker.mjs';
import { renderPage } from './it-infrastructure-page.mjs';
import { authenticatedRequest, testEnv } from './test-fixtures.mjs';

const base = 'https://it-infrastructure.onesa.eu';
const get = async path => deployment.fetch(await authenticatedRequest(new Request(base + path)), testEnv);
const capabilities = {demo: false, paymentMode: 'production', paymentCheckout: true, vouchers: true, networkAccess: true};
const page = (status = 200) => new Response('<html>home</html>', {status, headers: {'content-type': 'text/html; charset=utf-8'}});
const signIn = () => new Response(null, {status: 302, headers: {location: 'https://auth.onesa.eu/authorize'}});

// What each address answers when everything works; tests override single addresses.
function healthy(url) {
  if (url.endsWith('/api/capabilities')) return Response.json(capabilities);
  const item = MONITORS.find(x => x.health === url) ?? MONITORS.map(x => x.second).find(x => x?.health === url);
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
  assert.equal(result.calls.length, MONITORS.length + 2, 'one request each, plus the PasoFi app address and sales flags');
  assert.equal(new Set(result.calls.map(x => x.url)).size, result.calls.length);
  assert.ok(result.calls.every(x => x.options.redirect === 'manual' && x.options.signal instanceof AbortSignal));
  for (const item of MONITORS.filter(x => !x.webPage && !x.gated)) {
    assert.ok(Object.keys(item.expect).length > 0, item.name);
    assert.notEqual(new URL(item.health).pathname, '/', item.name + ' must not rely on a home page');
    assert.equal(new URL(item.health).host, new URL(item.url).host,
      item.name + ' must be checked through the website people open');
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
    () => Response.json({...capabilities, paymentMode: 'other'}), () => page(), signIn]) {
    const result = await check(url => url.endsWith('/api/capabilities') ? make() : undefined);
    assert.equal(result.by.PasoFi.state, 'unknown');
    if (make === signIn) assert.match(result.by.PasoFi.detail, /The request was redirected or refused before the service could be checked/);
  }
  assert.match(MONITORS.find(x => x.name === 'PasoFi').covers, /Real purchases are not tested/);
  const down = await check(only('PasoFi', () => new Response(null, {status: 502})));
  assert.equal(down.by.PasoFi.label, 'Not ready', 'sales flags never hide a service that is down');
});

test('PasoFi is a problem when its website, database, app address or sales settings fail', async () => {
  const pasofi = MONITORS.find(x => x.name === 'PasoFi');
  const timeout = () => { throw Object.assign(new Error('slow'), {name: 'TimeoutError'}); };
  const failures = [[() => new Response(null, {status: 404}), 'Not found'], [() => page(500), 'Not ready'],
    [() => Response.json({error: 'unavailable'}, {status: 503}), 'Not ready'], [timeout, 'Timed out'],
    [() => { throw new Error('offline'); }, 'Unreachable']];
  for (const [address, detail] of [[pasofi.health, /./], [pasofi.second.health, /^Problem at the address that receives card payment confirmations\. /],
    [pasofi.capabilities, /^The sales settings could not be read\. /]]) {
    for (const [make, label] of failures) {
      const {by} = await check(url => url === address ? make() : undefined);
      assert.equal(by.PasoFi.state, 'bad', address + ' ' + label);
      assert.equal(by.PasoFi.label, label);
      assert.match(by.PasoFi.detail, detail);
    }
  }
  const website = await check(url => new URL(url).host === 'pasofi.mobile.onesa.eu' ? page(503) : undefined);
  assert.equal(website.by.PasoFi.state, 'bad', 'a healthy app address never hides a broken website');
  assert.equal((await check(url => url === pasofi.health ? Response.json({products: [], candidate: true}) : undefined)).by.PasoFi.state, 'bad');
  assert.equal((await check(url => url === pasofi.second.health ? page() : undefined)).by.PasoFi.label, 'Wrong answer');
  const mixed = await check(url => url === pasofi.second.health ? signIn()
    : url === pasofi.capabilities ? Response.json({...capabilities, vouchers: false}) : undefined);
  assert.equal(mixed.by.PasoFi.label, 'Sales switched off', 'the most serious problem is the one shown');
});

test('one failed answer is asked again, and only a second failure is a problem', async () => {
  const slow = () => { throw Object.assign(new Error('slow'), {name: 'TimeoutError'}); };
  const address = MONITORS.find(x => x.name === 'Onesa Factory').health;
  for (const fail of [slow, () => new Response(null, {status: 503}), () => { throw new Error('offline'); }]) {
    let asked = 0;
    const once = await check(url => url === address && ++asked === 1 ? fail() : undefined);
    assert.equal(once.by['Onesa Factory'].state, 'ok');
    assert.equal(asked, 2);
    asked = 0;
    const twice = await check(url => { if (url === address) { asked++; return fail(); } });
    assert.equal(twice.by['Onesa Factory'].state, 'bad');
    assert.equal(asked, 2, 'never more than two requests');
  }
  let asked = 0;
  await check(url => { if (url === address) { asked++; return new Response(null, {status: 404}); } });
  assert.equal(asked, 1, 'a clear wrong answer is not repeated');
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

test('the page is private, lists the consoles and carries the Onesa lockup', async () => {
  const response = await get('/'), html = await response.text();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
  assert.match(html, /<span class="wordmark">onesa<span>UG<\/span><\/span>/);
  assert.match(html, /<span class="brandarea">IT Infrastructure<\/span><\/a><form method="post" action="\/auth\/logout">/);
  assert.match(html, /<div role="status"><h1 id="status-heading"/, 'a live region inside the heading leaves it without a name');
  const consoles = [...html.split('<div class="consoles">')[1].matchAll(/<a href="([^"]+)" target="_blank" rel="noopener noreferrer">([^<]+)<small>[^<]+<\/small>/g)];
  assert.deepEqual(consoles.map(x => x[2]), ['Oracle Cloud', 'Cloudflare', 'Tailscale', 'Portainer', 'GitHub', 'Vercel',
    'PasoFi session replays', 'Auth0', 'Neon', 'Portal administration', 'Internal docs']);
  assert.ok(consoles.every(x => new URL(x[1]).protocol === 'https:'));
  assert.doesNotMatch(html, /Smart (Factory|Logistics|Farmer)|dashboard\.render\.com|undefined|\[object/);
  assert.equal(consoles[6][1], 'https://onesa-ao.sentry.io/explore/replays/?project=4512541030482000');
});

test('the page always lists what each check covers, whatever the checks answer', async () => {
  const list = (await (await get('/')).text()).match(/<details id="status-about".*?<\/details>/s)[0];
  const entries = [...list.matchAll(/<li><strong>([^<]+)<\/strong><span>([^<]+)<\/span><\/li>/g)];
  assert.deepEqual(entries.map(x => x[1]), MONITORS.map(x => x.name));
  assert.deepEqual(entries.map(x => x[2]), MONITORS.map(x => x.covers));
  // The text stays on the page while a service is down, so it must not claim a result.
  for (const {name, covers} of MONITORS)
    assert.doesNotMatch(covers.split(/whether/i)[0], /\b(answers?|responds|loads|works|online|healthy|running|ready|fine)\b/i, name);
  const hostile = renderPage([{name: '<img src=x>', covers: '"><script>'}]);
  assert.match(hostile, /<li><strong>&lt;img src=x&gt;<\/strong><span>&quot;&gt;&lt;script&gt;<\/span><\/li>/);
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
async function openDashboard({answers, visible = true, storage = {}, scrollY = 0, open = false}) {
  const response = await get('/dashboard.js');
  assert.match(response.headers.get('content-type'), /^text\/javascript/);
  const element = () => ({innerHTML: '', textContent: '', className: '', listeners: {},
    addEventListener(type, fn) { this.listeners[type] = fn; }});
  const nodes = Object.fromEntries(['grid', 'about', 'heading', 'summary', 'time'].map(name => ['#status-' + name, element()]));
  nodes['#refresh-status'] = element();
  nodes['#status-about'].open = open;
  const timers = [], visited = [], scrolled = [], queue = [...answers];
  const document = {querySelector: selector => nodes[selector] ?? null, visibilityState: visible ? 'visible' : 'hidden', listeners: {},
    addEventListener(type, fn) { this.listeners[type] = fn; }};
  const context = createContext({document,
    fetch: async () => { const next = queue.length > 1 ? queue.shift() : queue[0]; return typeof next === 'number' ? new Response(null, {status: next}) : Response.json(next); },
    window: {scrollY, scrollTo: ({top}) => scrolled.push({top, open: nodes['#status-about'].open})},
    location: {assign: path => visited.push(path)},
    sessionStorage: {getItem: key => storage[key] ?? null, setItem: (key, value) => { storage[key] = value; }, removeItem: key => { delete storage[key]; }},
    setInterval: (fn, ms) => { timers.push(ms); return timers.length; }, Date, String, Number, Error, JSON, Promise});
  new Script(await response.text(), {filename: 'dashboard.js'}).runInContext(context);
  const settle = async () => { for (let i = 0; i < 50 && (i < 5 || nodes['#refresh-status'].textContent === 'Checking…'); i++) await new Promise(resolve => setImmediate(resolve)); };
  await settle();
  return {nodes, timers, visited, scrolled, storage, document, settle, summary: () => nodes['#status-summary'].textContent};
}
const service = (name, state, extra) => ({name, state, label: 'Label', detail: 'Detail', url: 'https://portal.onesa.eu',
  links: [{label: 'Server', url: 'https://cloud.oracle.com'}], ...extra});
const payload = (...services) => ({checkedAt: '2026-12-26T00:00:00.000Z', services});

test('the dashboard says plainly whether anything is wrong', async () => {
  const mixed = await openDashboard({answers: [payload(service('<img src=x onerror=alert(1)>', 'bad'), service('B', 'unknown'),
    service('C', 'ok'), service('D', 'ok'), service('E', 'gated'))]});
  assert.equal(mixed.summary(), '1 problem found, 1 unclear');
  assert.equal(mixed.nodes['#status-heading'].className, 'dot bad');
  assert.match(mixed.nodes['#status-time'].textContent, /^4 services checked at /);
  assert.deepEqual(mixed.timers, [60000]);
  const calm = await openDashboard({answers: [payload(service('A', 'ok'), service('B', 'ok'), service('C', 'gated'))]});
  assert.equal(calm.summary(), 'No problems found');
  assert.equal(calm.nodes['#status-heading'].className, 'dot ok');
  assert.match(calm.nodes['#status-time'].textContent, /^2 services checked at /);
  const unclear = await openDashboard({answers: [payload(service('A', 'ok'), service('B', 'unknown'))]});
  assert.equal(unclear.summary(), '1 service unclear', 'an unclear answer must not read as no problems');
  assert.equal(unclear.nodes['#status-heading'].className, 'dot unknown');
  const several = await openDashboard({answers: [payload(service('A', 'bad'), service('B', 'bad'))]});
  assert.equal(several.summary(), '2 problems found');
});

test('only a service that needs attention takes up space', async () => {
  const {nodes} = await openDashboard({answers: [payload(service('A', 'bad'), service('B', 'unknown'),
    service('C', 'ok'), service('D', 'ok'), service('E', 'gated'))]});
  const grid = nodes['#status-grid'].innerHTML;
  const issues = grid.match(/<article class="issue .*?<\/article>/g), working = grid.match(/<li>.*?<\/li>/g);
  assert.deepEqual([issues.length, working.length], [2, 2]);
  assert.match(issues[1], /class="issue unknown"><h2>B <span>Label<\/span><\/h2><p>Detail<\/p>/);
  assert.match(issues[1], /aria-label="Server for B">Server<\/a>/);
  assert.match(working[0], /^<li><a href="https:\/\/portal\.onesa\.eu"[^>]*class="dot ok"><span>C<span class="sr-only">, Label, opens in a new tab<\/span><\/span><\/a><\/li>$/);
  assert.doesNotMatch(grid, />E</, 'a service that cannot be checked is never shown as working');
});

test('every service field is HTML-escaped', async () => {
  const mark = '"><img src=x onerror=alert(1)>';
  for (const state of ['bad', 'unknown', 'ok']) {
    const {nodes} = await openDashboard({answers: [payload(service(mark, state,
      {label: mark, detail: mark, url: 'https://a.invalid/' + mark, links: [{label: mark, url: 'https://b.invalid/' + mark}]}))]});
    const grid = nodes['#status-grid'].innerHTML;
    assert.match(grid, /&lt;img/);
    assert.doesNotMatch(grid, /<img|"">/, state);
  }
});

test('an unchanged minute leaves the services and the Refresh button in place for keyboard users', async () => {
  const same = payload(service('A', 'ok')), changed = payload(service('A', 'bad'));
  const open = await openDashboard({answers: [same, same, changed]});
  const grid = open.nodes['#status-grid'], button = open.nodes['#refresh-status'];
  let written = 0, markup = grid.innerHTML;
  Object.defineProperty(grid, 'innerHTML', {get: () => markup, set: value => { written++; markup = value; }});
  button.listeners.click(); await open.settle();
  assert.equal(written, 0);
  button.listeners.click(); await open.settle();
  assert.equal(written, 1);
  assert.match(markup, /class="issue bad"/);
  assert.equal(button.disabled, undefined, 'a disabled button drops focus');
});

test('an unavailable status endpoint is reported instead of loading forever', async () => {
  const {nodes, summary, settle} = await openDashboard({answers: [payload(service('A', 'ok')), 502]});
  assert.equal(nodes['#status-heading'].className, 'dot ok');
  nodes['#refresh-status'].listeners.click(); await settle();
  assert.equal(summary(), 'Status check unavailable');
  assert.equal(nodes['#status-heading'].className, 'dot bad');
  assert.equal(nodes['#status-time'].textContent, '', 'no old check time beside a failed check');
  assert.equal(nodes['#refresh-status'].textContent, 'Refresh');
  assert.match(nodes['#status-grid'].innerHTML, /Could not load the checks/);
  assert.doesNotMatch(nodes['#status-grid'].innerHTML, /dot ok/);
});

test('an open page renews its sign-in once and returns to the same place', async () => {
  const storage = {};
  const expired = await openDashboard({answers: [401], storage, scrollY: 640, open: true});
  assert.deepEqual(expired.visited, ['/auth/login']);
  const again = await openDashboard({answers: [401], storage});
  assert.deepEqual(again.visited, [], 'a sign-in that did not hold is offered as a link, not repeated');
  assert.equal(again.summary(), 'Session expired');
  assert.match(again.nodes['#status-grid'].innerHTML, /href="\/auth\/login"/);
  const returned = await openDashboard({answers: [payload(service('A', 'ok'))], storage});
  assert.deepEqual(returned.scrolled, [{top: 640, open: true}], 'the open list decides the height, so it opens first');
  assert.equal(storage['infrastructure-scroll'] ?? storage['infrastructure-open'], undefined);
  const later = await openDashboard({answers: [payload(service('A', 'ok'))], storage});
  assert.deepEqual([later.scrolled, later.nodes['#status-about'].open], [[], false], 'the place is used only once');
});

test('a renewal keeps a closed list closed and never moves the page after a failed first check', async () => {
  const storage = {};
  await openDashboard({answers: [401], storage, scrollY: 200, open: false});
  const closed = await openDashboard({answers: [payload(service('A', 'ok'))], storage});
  assert.deepEqual(closed.scrolled, [{top: 200, open: false}]);
  const second = {};
  await openDashboard({answers: [401], storage: second, scrollY: 640, open: true});
  const failed = await openDashboard({answers: [502, payload(service('A', 'ok'))], storage: second});
  assert.deepEqual(failed.scrolled, [{top: 640, open: true}]);
  failed.nodes['#status-about'].open = false;
  failed.nodes['#refresh-status'].listeners.click(); await failed.settle();
  assert.equal(failed.summary(), 'No problems found');
  assert.equal(failed.scrolled.length, 1);
  assert.equal(failed.nodes['#status-about'].open, false, 'the reader closed it, so it stays closed');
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
