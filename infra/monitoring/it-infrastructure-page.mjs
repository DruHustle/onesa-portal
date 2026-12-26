// The IT Infrastructure page: markup, styles, browser script and icon.
// Status checks live in it-infrastructure-worker.mjs, sign-in in infrastructure-auth.mjs.

const CONSOLES = [
  {id: 'operations', eyebrow: '01 · Infrastructure', title: 'Runtime & network',
    intro: 'Cloud infrastructure, cluster operations and private access.', tiles: [
      {mark: 'OC', name: 'Oracle Cloud', url: 'https://cloud.oracle.com', featured: true,
        text: 'The server that runs the Onesa products, its networking and resources', foot: 'Cloud compute'},
      {mark: 'PT', name: 'Portainer', url: 'https://portainer.onesa.eu',
        text: 'The Kubernetes cluster and its workloads. The products run in Docker, outside this cluster', foot: 'Cluster control'},
      {mark: 'TS', name: 'Tailscale', url: 'https://console.tailscale.com/admin/machines',
        text: 'Private network, connected machines and SSH access management', foot: 'Private connectivity'},
      {mark: 'CF', name: 'Cloudflare', url: 'https://dash.cloudflare.com/ffe41f6678793e8dcc7f4a1c2f5e60d8/home',
        text: 'DNS, tunnels, Zero Trust access policies and edge security', foot: 'Network security'},
    ]},
  {id: 'delivery', eyebrow: '02 · Engineering', title: 'Delivery & observability',
    intro: 'Code, deployment pipelines and application monitoring.', tiles: [
      {mark: 'VC', name: 'Vercel', url: 'https://vercel.com/druhustles-projects',
        text: 'Onesa frontend deployments, logs, runtime and project settings', foot: 'Frontend deployments'},
      {mark: 'GH', name: 'GitHub', url: 'https://github.com/DruHustle',
        text: 'Source repositories, pull requests, workflows and CI checks', foot: 'Source & CI'},
      {mark: 'SE', name: 'PasoFi session replays', url: 'https://onesa-ao.sentry.io/explore/replays/?project=4512541030482000',
        text: 'Review how customers use PasoFi and investigate reported issues', foot: 'Sentry'},
    ]},
  {id: 'administration', eyebrow: '03 · Administration', title: 'Identity, data & knowledge',
    intro: 'Identity administration, data services and internal operations.', tiles: [
      {mark: 'A0', name: 'Auth0', url: 'https://manage.auth0.com/dashboard/eu/onesa/',
        text: 'Onesa identity tenant, authentication clients and policies', foot: 'Identity platform'},
      {mark: 'NE', name: 'Neon', url: 'https://console.neon.tech',
        text: 'Staging PostgreSQL databases and database management', foot: 'Staging data'},
      {mark: 'DO', name: 'Internal documents', url: 'https://docs.internal.onesa.eu',
        text: 'Engineering standards, private documentation and operating procedures', foot: 'Internal knowledge'},
      {mark: 'CP', name: 'Onesa Company Portal', url: 'https://portal.onesa.eu/admin',
        text: 'Organizational administration and staff access management', foot: 'Company administration'},
    ]},
];

const escape = value => value.replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const tile = ({mark, name, url, text, foot, featured}) =>
  `<a class="tile${featured ? ' featured' : ''}" href="${escape(url)}" target="_blank" rel="noopener noreferrer" aria-label="Open ${escape(name)} in a new tab">` +
  `<div class="tiletop"><span class="mark" aria-hidden="true">${mark}</span><span class="ext" aria-hidden="true">↗</span></div>` +
  `<h3>${escape(name)}</h3><p>${escape(text)}</p><div class="tilefoot">${escape(foot)}</div></a>`;
const section = ({id, eyebrow, title, intro, tiles}) => `
<section class="section" id="${id}">
<div class="sectionhead"><div><p class="eyebrow">${escape(eyebrow)}</p><h2>${escape(title)}</h2><p>${escape(intro)}</p></div>
<div class="count">${tiles.length} consoles</div></div>
<div class="grid">${tiles.map(tile).join('\n')}</div>
</section>`;

const STYLE = `
/* The Onesa UG lockup: same geometry as .wordmark in onesa-portal-base.css. */
@property --onesa-wordmark-em{syntax:'<length>';inherits:true;initial-value:0px}
:root{color-scheme:dark;--bg:#081417;--line:#244044;--muted:#9db1b3;--mint:#7decc1;--bright:#00dba5;--text:#e8f6f2}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;min-height:100vh;color:var(--text);font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:radial-gradient(ellipse 1100px 600px at 84% -11%,rgba(0,160,135,.18),transparent 62%),radial-gradient(ellipse 600px 440px at -20% 30%,rgba(56,111,136,.12),transparent 70%),var(--bg)}
a{color:inherit;text-decoration:none}
a:focus-visible,button:focus-visible{outline:3px solid var(--mint);outline-offset:3px}
.wrap{max-width:1240px;padding:0 26px;margin:auto}
.top{min-height:70px;padding:12px 0;border-bottom:1px solid rgba(180,255,225,.09);display:flex;align-items:center;justify-content:space-between;gap:16px}
.brand{display:flex;align-items:center;gap:14px;min-height:44px}
.wordmark{--onesa-wordmark-em:1em;display:flex;align-items:center;gap:.065em;font-size:27px;font-weight:800;letter-spacing:-.03em}
.wordmark>span{box-sizing:border-box;display:inline-grid;place-items:center;flex-shrink:0;inline-size:2.22em;block-size:1.8em;border:max(1px,.13em) solid currentColor;font-size:max(.14em,.375rem);line-height:1;letter-spacing:.02em;white-space:nowrap;position:relative;top:calc(var(--onesa-wordmark-em)*.4026 - .9em)}
.brandarea{border-left:1px solid #35645b;padding-left:14px;font-size:14px;color:#b5cbc8}
.topright{display:flex;align-items:center;gap:16px}
.topright form{margin:0}
.private{font-size:12px;letter-spacing:.1em;font-weight:800;color:#98ffd6;display:flex;align-items:center;gap:9px;border:1px solid #28604d;padding:9px 13px;border-radius:999px;background:#0e2b25}
.private:before{content:"";width:7px;height:7px;border-radius:50%;background:var(--bright)}
.toplink{font-size:13px;color:var(--muted)}
.toplink:hover{color:#fff}
.hero{padding:38px 0 26px}
.eyebrow{color:var(--mint);font-size:12px;font-weight:800;letter-spacing:.16em;text-transform:uppercase;margin:0 0 9px}
h1{font-size:clamp(27px,3.5vw,42px);line-height:1.12;letter-spacing:-.04em;font-weight:750;max-width:790px;margin:0}
h1 span{color:var(--mint)}
.intro{font-size:15px;line-height:1.6;max-width:760px;color:#aac1c1;margin:12px 0 18px}
.actions{display:flex;gap:11px;flex-wrap:wrap}
.action{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;border:1px solid #47605b;border-radius:9px;font-size:13px;font-weight:750;transition:transform .15s,background .15s}
.action:hover,.tile:hover{transform:translateY(-2px)}
.action.primary{background:#0bd49f;color:#06211e;border-color:#0bd49f}
.action.secondary{background:rgba(25,53,53,.5)}
.small-button{font:inherit;font-size:13px;font-weight:700;color:var(--text);background:#193332;border:1px solid #35645b;border-radius:8px;min-height:40px;padding:0 13px;cursor:pointer;white-space:nowrap}
.small-button:hover{background:#205044}
.status-panel{border:1px solid var(--line);border-radius:14px;background:rgba(17,34,38,.84);padding:17px;margin:0 0 18px}
.status-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px 20px}
.status-head>div:first-child{flex:1 1 320px}
.status-head h2{font-size:18px;letter-spacing:-.02em;margin:0 0 4px}
.status-note{margin:0;font-size:13px;color:var(--muted);line-height:1.5}
.status-tools{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px}
.status-summary{font-size:14px;font-weight:700}
.status-summary.ok{color:#73e6b8}
.status-summary.unknown{color:#f2c77d}
.status-summary.bad{color:#ff948e}
.status-time{font-size:12px;color:var(--muted)}
.status-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,215px),1fr));gap:9px;margin-top:14px}
.status-card{min-width:0;display:flex;flex-direction:column;border:1px solid #284144;border-radius:10px;background:#0d2023;padding:11px 12px 6px;font-size:13px}
.status-card.bad{border-color:#a4544f}
.status-card.unknown{border-color:#7d6638}
.status-title{display:flex;flex-wrap:wrap;justify-content:space-between;gap:2px 10px;font-size:14px;font-weight:700}
.status-state{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:#a9c0bd}
.status-state:before{content:"";width:8px;height:8px;border-radius:50%;border:2px solid currentColor}
.status-state.ok{color:#73e6b8}
.status-state.unknown{color:#f2c77d}
.status-state.bad{color:#ff948e}
.status-state.ok:before,.status-state.bad:before{background:currentColor}
.status-state.bad:before{border-radius:1px}
.status-detail{flex:1;font-size:12px;line-height:1.45;color:#a0b8b8;margin:5px 0 2px;overflow-wrap:anywhere}
.status-links{display:flex;flex-wrap:wrap;gap:0 16px;font-size:13px;color:#a5dfc6}
.status-links a{display:inline-flex;align-items:center;min-height:32px;text-decoration:underline;text-underline-offset:3px}
.status-links a:hover{color:#fff}
.section{padding:10px 0 20px;scroll-margin-top:20px}
.sectionhead{border-top:1px solid rgba(180,255,225,.12);padding:23px 0 14px;display:flex;justify-content:space-between;align-items:end;gap:20px}
.sectionhead h2{font-size:20px;margin:0 0 5px;letter-spacing:-.025em;font-weight:740}
.sectionhead p:last-child{margin:0;color:var(--muted);font-size:13px}
.count{font-size:12px;color:#9cb6b3;white-space:nowrap}
.grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
.tile{border:1px solid var(--line);border-radius:12px;background:linear-gradient(165deg,rgba(21,43,45,.88),rgba(12,30,34,.94));padding:15px;min-height:170px;display:flex;flex-direction:column;transition:transform .15s,border-color .15s}
.tile:hover{border-color:#3b937c;background:linear-gradient(165deg,#193b3c,#11282d)}
.tile.featured{border-color:#287a63;background:linear-gradient(150deg,rgba(13,84,66,.49),rgba(13,39,41,.96))}
.tiletop{display:flex;justify-content:space-between;align-items:center}
.mark{width:32px;height:32px;display:grid;place-items:center;border-radius:8px;background:#1c4141;border:1px solid rgba(167,255,217,.14);font-size:12px;font-weight:850;color:#a5ead4}
.tile.featured .mark{background:#14c493;color:#05271f}
.ext{font-size:17px;color:#789f9c}
.tile h3{font-size:15px;letter-spacing:-.02em;margin:13px 0 6px;font-weight:720}
.tile p{font-size:13px;line-height:1.5;color:#a0b8b8;margin:0;flex:1}
.tilefoot{color:#8ce7c4;font-size:12px;font-weight:750;padding-top:12px}
.foot{border-top:1px solid rgba(180,255,225,.13);margin-top:20px;padding:17px 0 24px;display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px 20px;color:#91a9a7;font-size:12px}
.foot strong{color:#c7e8df}
@media(max-width:1000px){.grid{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:760px){.toplink{display:none}.grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:560px){.wrap{padding:0 16px}.private{display:none}.hero{padding:26px 0 20px}.status-panel{padding:14px}.status-tools{width:100%}.status-tools .small-button{margin-left:auto}.grid{grid-template-columns:1fr}.tile{min-height:0}.count{display:none}}
@media(max-width:350px){.top{gap:10px}.topright{gap:0}.brand{gap:9px}.brandarea{padding-left:9px;font-size:13px}.wordmark{font-size:22px}}
@media(pointer:coarse){.small-button,.status-links a{min-height:44px}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}.tile,.action{transition:none}.tile:hover,.action:hover{transform:none}}
@media(forced-colors:active){.status-state:before{forced-color-adjust:none}}
`;

export const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#081417"><title>Onesa · IT Infrastructure</title><link rel="icon" type="image/svg+xml" href="/favicon.svg"><style>${STYLE}</style></head><body><div class="wrap">
<header class="top"><a class="brand" href="/" aria-label="Onesa UG IT Infrastructure home"><span class="wordmark">onesa<span>UG</span></span><span class="brandarea">IT Infrastructure</span></a><div class="topright"><span class="private">OWNER ACCESS</span><a class="toplink" href="#operations">Consoles ↓</a></div></header>
<main><div class="hero"><p class="eyebrow">Infrastructure operations</p><h1>One place for everything <span>behind the scenes.</span></h1><p class="intro">Your secure starting point for the services that keep Onesa running — from servers and network security to deployment pipelines, monitoring and internal systems.</p><div class="actions"><a class="action primary" href="https://cloud.oracle.com" target="_blank" rel="noopener noreferrer">Open Oracle Cloud ↗</a><a class="action secondary" href="#operations">Explore consoles ↓</a></div></div>
<section class="status-panel" aria-labelledby="health-title"><div class="status-head"><div><h2 id="health-title">Service health</h2><p class="status-note">Read from each service's own health address, once a minute. It does not test sign-in, payments or a customer's connection.</p></div><div class="status-tools"><span id="status-summary" class="status-summary" role="status">Checking services…</span><span id="status-time" class="status-time"></span><button class="small-button" id="refresh-status" type="button">Refresh</button></div></div><div id="status-grid" class="status-grid"><div class="status-card">Loading service checks…</div></div></section>
${CONSOLES.map(section).join('\n')}
</main><footer class="foot"><span><strong>Onesa UG</strong> · Private infrastructure directory</span><span>Access is restricted. Each linked service keeps its own sign-in.</span></footer></div><script defer src="/dashboard.js"></script></body></html>`;

export const DASHBOARD_JS = String.raw`
const grid = document.querySelector("#status-grid");
const summary = document.querySelector("#status-summary");
const time = document.querySelector("#status-time");
const button = document.querySelector("#refresh-status");
let busy = false;
let paused = false;
let shown = "";
const esc = value => String(value).replace(/[&<>"']/g, c =>
  ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"}[c]));

function say(text, state) {
  // Unchanged text is left alone so a screen reader hears only real changes.
  if (summary.textContent !== text) summary.textContent = text;
  summary.className = "status-summary " + state;
}
// Unchanged cards stay in place, so keyboard and screen reader focus is not lost
// every minute. For the same reason the Refresh button is never disabled.
function show(markup) {
  if (markup !== shown) grid.innerHTML = shown = markup;
}
function link(item, label, url) {
  return '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer" aria-label="' +
    esc(label + " for " + item.name) + '">' + esc(label) + '</a>';
}
function card(item) {
  return '<article class="status-card ' + esc(item.state) + '"><div class="status-title"><span>' + esc(item.name) +
    '</span><span class="status-state ' + esc(item.state) + '">' + esc(item.label) +
    '</span></div><p class="status-detail">' + esc(item.detail) + '</p><div class="status-links">' +
    link(item, "Open", item.url) + item.links.map(x => link(item, x.label, x.url)).join("") + '</div></article>';
}
// Access is rechecked every five minutes. While the person's Onesa sign-in lasts,
// a new sign-in returns here without a password, so a page left open renews itself.
function renewSignIn() {
  try {
    const last = Number(sessionStorage.getItem("infrastructure-renewed")) || 0;
    if (Date.now() - last < 60000) return false;
    sessionStorage.setItem("infrastructure-renewed", String(Date.now()));
    sessionStorage.setItem("infrastructure-scroll", String(window.scrollY));
  } catch { return false; }
  location.assign("/auth/login");
  return true;
}
function restoreScroll() {
  try {
    const position = Number(sessionStorage.getItem("infrastructure-scroll"));
    sessionStorage.removeItem("infrastructure-scroll");
    if (position > 0) window.scrollTo({top: position, behavior: "instant"});
  } catch {}
}
function showExpired() {
  time.textContent = "";
  if (document.visibilityState !== "visible") {
    paused = true;
    say("Paused while this tab is hidden", "gated");
    return;
  }
  if (renewSignIn()) { say("Renewing your sign-in…", "gated"); return; }
  say("Session expired", "gated");
  show('<div class="status-card"><a href="/auth/login">Sign in to view service checks</a></div>');
}

async function refresh() {
  if (busy) return;
  busy = true;
  button.textContent = "Checking…";
  try {
    const response = await fetch("/api/status", {cache: "no-store"});
    if (response.status === 401) { showExpired(); return; }
    if (!response.ok) throw Error("Status endpoint returned " + response.status);
    const data = await response.json();
    const count = state => data.services.filter(x => x.state === state).length;
    const bad = count("bad"), unknown = count("unknown"), gated = count("gated");
    show(data.services.map(card).join(""));
    // "No problems found" needs a clear answer from every service that can be checked.
    say([bad ? bad + (bad === 1 ? " problem" : " problems") : !unknown && "No problems found",
      unknown && unknown + " unclear", count("ok") + " working", gated && gated + " not checkable"].filter(Boolean).join(" · "),
      bad ? "bad" : unknown ? "unknown" : "ok");
    time.textContent = "Checked " + new Date(data.checkedAt).toLocaleTimeString([], {hour:"2-digit", minute:"2-digit"});
    restoreScroll();
  } catch {
    time.textContent = "";
    say("Status check unavailable", "bad");
    show('<div class="status-card">Could not load the checks. Try Refresh, or open Cloudflare below.</div>');
  } finally {
    busy = false;
    button.textContent = "Refresh";
  }
}
button.addEventListener("click", refresh);
document.addEventListener("visibilitychange", () => {
  if (paused && document.visibilityState === "visible") { paused = false; refresh(); }
});
refresh();
setInterval(refresh, 60000);
`;

// The company icon, unchanged from onesa-portal-frontend/public/brand/icons/v1/onesa-company.svg.
export const ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><title>Onesa Company</title><g fill="#0a1d31" stroke="#407cce" stroke-width="2"><rect x="1" y="1" width="30" height="30" rx="7"/></g><path d="M5.43,13.12 5.58,13.12 5.58,12.39 5.72,12.39 5.72,11.67 5.87,11.67 6.01,10.80 6.16,10.80 6.16,10.51 6.30,10.51 6.30,10.22 6.45,10.22 6.74,9.35 7.03,9.21 7.03,8.91 7.32,8.77 7.32,8.48 7.46,8.48 7.46,8.34 7.61,8.34 7.61,8.19 7.75,8.19 7.75,8.04 7.90,8.04 8.62,7.17 8.91,7.17 8.91,7.03 9.06,7.03 9.21,6.74 9.50,6.74 9.64,6.45 9.93,6.45 9.93,6.30 10.22,6.30 10.22,6.16 10.51,6.16 10.51,6.01 10.95,6.01 10.95,5.87 11.81,5.72 11.81,5.58 12.39,5.58 12.39,5.43 16.16,5.43 16.16,5.58 16.74,5.58 16.74,5.72 17.18,5.72 17.18,5.87 18.05,6.01 18.05,6.16 18.34,6.16 18.34,6.30 19.21,6.59 19.50,7.03 19.79,7.03 20.08,7.46 20.37,7.46 20.37,7.61 20.95,8.04 20.95,8.34 21.09,8.34 21.09,8.48 21.53,8.77 21.53,9.06 21.82,9.21 21.82,9.50 21.96,9.50 21.96,9.79 22.11,9.79 22.11,10.07 22.25,10.07 22.25,10.36 22.40,10.36 22.40,10.65 22.54,10.65 22.54,11.09 22.69,11.09 22.69,11.38 22.83,11.38 22.83,11.96 22.98,11.96 22.98,12.54 23.12,12.54 23.12,13.55 23.27,13.55 23.27,16.60 23.12,16.60 23.12,17.61 22.98,17.61 22.98,18.05 22.83,18.05 22.83,18.63 22.69,18.63 22.54,19.50 22.40,19.50 22.40,19.79 22.25,19.79 21.96,20.66 21.67,20.80 21.53,21.38 20.80,21.96 20.80,22.25 20.52,22.25 19.79,23.12 19.21,23.27 19.06,23.56 18.77,23.56 18.77,23.70 18.48,23.70 18.48,23.85 18.20,23.85 18.20,23.99 17.91,23.99 17.91,24.14 17.47,24.14 17.47,24.29 17.03,24.29 17.03,24.43 16.60,24.43 16.60,24.57 15.73,24.57 15.73,24.72 12.97,24.72 12.97,24.57 11.52,24.43 11.52,24.29 10.80,24.14 10.80,23.99 10.51,23.99 10.51,23.85 10.22,23.85 10.22,23.70 9.35,23.41 9.21,23.12 8.91,23.12 8.91,22.98 8.77,22.98 8.04,22.11 7.75,22.11 7.75,21.82 7.17,21.38 7.17,21.09 6.88,20.95 6.74,20.37 6.45,20.23 6.45,19.79 6.30,19.79 6.30,19.50 6.16,19.50 6.16,19.21 6.01,19.21 6.01,18.77 5.87,18.77 5.87,18.34 5.72,18.34 5.58,17.03 5.43,17.03 5.43,13.12ZM8.04,13.26 8.04,17.18 8.19,17.18 8.34,18.34 8.48,18.34 8.48,18.63 8.62,18.63 8.77,19.35 8.91,19.35 9.06,19.79 9.35,19.93 9.35,20.23 9.50,20.23 9.50,20.37 9.64,20.37 9.64,20.52 9.79,20.52 9.79,20.66 9.93,20.66 10.65,21.53 11.23,21.67 11.38,21.96 11.81,21.96 11.81,22.11 12.11,22.11 12.11,22.25 13.12,22.40 13.12,22.54 15.44,22.54 15.44,22.40 16.60,22.25 16.60,22.11 16.89,22.11 16.89,21.96 17.76,21.67 18.05,21.24 18.34,21.24 18.34,21.09 19.06,20.52 19.06,20.23 19.50,19.93 19.50,19.64 19.79,19.50 19.79,19.06 19.93,19.06 19.93,18.77 20.08,18.77 20.08,18.48 20.23,18.48 20.23,17.91 20.37,17.91 20.37,17.47 20.52,17.47 20.52,16.45 20.66,16.45 20.66,13.70 20.52,13.70 20.52,12.68 20.37,12.68 20.37,12.25 20.23,12.25 20.08,11.38 19.93,11.38 19.93,11.09 19.79,11.09 19.50,10.22 19.06,9.93 19.06,9.64 18.92,9.64 18.20,8.77 17.91,8.77 17.76,8.48 17.18,8.34 17.03,8.04 16.60,8.04 16.60,7.90 16.16,7.90 16.16,7.75 15.58,7.75 15.58,7.61 13.12,7.61 13.12,7.75 12.39,7.75 12.39,7.90 12.11,7.90 12.11,8.04 11.67,8.04 11.67,8.19 10.80,8.48 10.80,8.62 10.65,8.62 10.51,8.91 10.22,8.91 10.22,9.06 9.35,9.79 9.35,10.07 9.06,10.22 9.06,10.51 8.91,10.51 8.91,10.80 8.77,10.80 8.77,11.09 8.62,11.09 8.62,11.52 8.48,11.52 8.48,11.81 8.34,11.81 8.34,12.54 8.19,12.54 8.19,13.26 8.04,13.26Z" fill="#4ed6e7" fill-rule="evenodd"/></svg>`;
