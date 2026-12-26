// The IT Infrastructure page: markup, styles, browser script and icon.
// Status checks live in it-infrastructure-worker.mjs, sign-in in infrastructure-auth.mjs.
// Keep it quiet: it answers "is anything wrong?" and links to the consoles. A
// service takes up space only while it needs attention.

const CONSOLES = [
  {title: 'Servers & network', links: [
    ['Oracle Cloud', 'Server for all products', 'https://cloud.oracle.com'],
    ['Cloudflare', 'Domains and access', 'https://dash.cloudflare.com/ffe41f6678793e8dcc7f4a1c2f5e60d8/home'],
    ['Tailscale', 'Private network', 'https://console.tailscale.com/admin/machines'],
    ['Portainer', 'Kubernetes cluster', 'https://portainer.onesa.eu'],
  ]},
  {title: 'Code & websites', links: [
    ['GitHub', 'Code and checks', 'https://github.com/DruHustle'],
    ['Vercel', 'Website releases', 'https://vercel.com/druhustles-projects'],
    ['PasoFi session replays', 'Sentry', 'https://onesa-ao.sentry.io/explore/replays/?project=4512541030482000'],
  ]},
  {title: 'Accounts & data', links: [
    ['Auth0', 'Sign-in', 'https://manage.auth0.com/dashboard/eu/onesa/'],
    ['Neon', 'Stored files and backups', 'https://console.neon.tech'],
    ['Portal administration', 'Staff access', 'https://portal.onesa.eu/admin'],
    ['Internal docs', 'Procedures', 'https://docs.internal.onesa.eu'],
  ]},
];

const escape = value => value.replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const consoleLink = ([name, hint, url]) => `<li><a href="${escape(url)}" target="_blank" rel="noopener noreferrer">` +
  `${escape(name)}<small>${escape(hint)}</small><span class="sr-only">, opens in a new tab</span></a></li>`;
const consoleGroup = ({title, links}) =>
  `<section><h2>${escape(title)}</h2><ul>${links.map(consoleLink).join('')}</ul></section>`;

const coverage = ({name, covers}) => `<li><strong>${escape(name)}</strong><span>${escape(covers)}</span></li>`;

const STYLE = `
/* The Onesa UG lockup: same geometry as .wordmark in onesa-portal-base.css. */
@property --onesa-wordmark-em{syntax:'<length>';inherits:true;initial-value:0px}
:root{color-scheme:dark;--row:40px;--rows:4;--bg:#081417;--line:#1d3438;--muted:#9db1b3;--mint:#7decc1;--text:#e8f6f2;--ok:#4fd6a4;--unknown:#f2c77d;--bad:#ff948e}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;color:var(--text);background:var(--bg);font:15px/1.5 Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
a{color:inherit;text-decoration:none}
ul{list-style:none;margin:0;padding:0}
a:focus-visible,button:focus-visible,summary:focus-visible{outline:2px solid var(--mint);outline-offset:3px;border-radius:4px}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.wrap{max-width:960px;padding:0 28px 56px;margin:auto}
.top{min-height:76px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:16px}
.top form{margin:0}
.brand{display:flex;flex-wrap:wrap;align-items:center;gap:0 14px;min-height:44px}
.wordmark{--onesa-wordmark-em:1em;display:flex;align-items:center;gap:.065em;font-size:27px;line-height:normal;font-weight:800;letter-spacing:-.03em}
.wordmark>span{box-sizing:border-box;display:inline-grid;place-items:center;flex-shrink:0;inline-size:2.22em;block-size:1.8em;border:max(1px,.13em) solid currentColor;font-size:max(.14em,.375rem);line-height:1;letter-spacing:.02em;white-space:nowrap;position:relative;top:calc(var(--onesa-wordmark-em)*.4026 - .9em)}
.brandarea{border-left:1px solid #35645b;padding-left:14px;font-size:14px;color:#b5cbc8}
.small-button{font:inherit;font-size:14px;color:var(--muted);background:none;border:0;min-height:32px;padding:0;cursor:pointer;text-decoration:underline;text-decoration-color:transparent;text-underline-offset:4px}
.status-line .small-button{text-decoration-color:#35645b}
.small-button:hover{color:var(--text);text-decoration-color:currentColor}
.dot:before{content:"";box-sizing:border-box;flex:none;width:9px;height:9px;border-radius:50%;border:2px solid var(--muted)}
.dot.ok:before{background:var(--ok);border-color:var(--ok)}
.dot.unknown:before{border-color:var(--unknown)}
.dot.bad:before{background:var(--bad);border-color:var(--bad);border-radius:1px}
.health{padding:44px 0 36px}
h1{display:flex;align-items:center;gap:13px;font-size:clamp(25px,4vw,32px);line-height:1.25;letter-spacing:-.025em;font-weight:680;margin:0}
h1.dot:before{width:14px;height:14px}
.status-line{display:flex;flex-wrap:wrap;align-items:center;gap:0 16px;min-height:32px;margin:4px 0 26px 27px;font-size:14px;color:var(--muted)}
/* Room for the longer "Checking…", so a check never moves the page. */
#refresh-status{min-width:5.2em;text-align:left}
.status-grid{min-height:calc(var(--row)*var(--rows))}
.issue{border-left:3px solid var(--unknown);padding:2px 0 2px 16px;margin-bottom:22px}
.issue.bad{border-color:var(--bad)}
.issue h2{font-size:16px;font-weight:650;margin:0}
.issue h2 span{color:var(--unknown);font-weight:500;margin-left:8px}
.issue.bad h2 span{color:var(--bad)}
.issue p{margin:2px 0 0;color:#b9cccb;overflow-wrap:anywhere}
.issue-links{display:flex;flex-wrap:wrap;gap:0 20px;font-size:14px;color:var(--mint)}
.issue-links a{display:inline-flex;align-items:center;min-height:32px;text-decoration:underline;text-underline-offset:4px}
.services{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:0 20px}
.services a{display:flex;align-items:center;gap:11px;min-height:var(--row)}
.services a:hover,.consoles a:hover{color:var(--mint)}
.about{margin-top:14px;font-size:14px;color:var(--muted)}
.about summary{display:inline-flex;align-items:center;min-height:32px;cursor:pointer}
.about summary:before{content:"+";content:"+" / "";width:19px}
.about[open] summary:before{content:"–";content:"–" / ""}
.about summary::-webkit-details-marker{display:none}
.about summary:hover{color:var(--text)}
.about p{margin:4px 0 12px;max-width:680px}
.about li{display:grid;grid-template-columns:150px minmax(0,1fr);gap:16px;padding:4px 0}
.about strong{color:var(--text);font-weight:500}
.consoles{border-top:1px solid var(--line);padding-top:32px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:32px 20px}
.consoles h2{font-size:14px;font-weight:500;color:var(--muted);margin:0 0 8px}
.consoles a{display:block;padding:7px 0}
.consoles small{display:block;font-size:13px;line-height:1.4;color:var(--muted)}
/* On narrow phones the time has a line of its own from the start, so it moves nothing. */
@media(max-width:374px){#status-time{flex-basis:100%;min-height:1.5em}}
@media(min-width:375px){#status-time:empty{display:none}}
@media(max-width:820px){:root{--rows:5}.services{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:600px){:root{--rows:7}.wrap{padding:0 20px 40px}.health{padding:26px 0 28px}.services{grid-template-columns:repeat(2,minmax(0,1fr));gap:0 12px}.about li{grid-template-columns:1fr;gap:0;padding:6px 0}.consoles{grid-template-columns:1fr;gap:26px}.consoles a{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:44px;padding:4px 0}.consoles small{text-align:right}}
@media(max-width:350px){:root{--rows:13}.top{gap:0 10px}.brand{gap:0 9px}.brandarea{padding-left:9px;font-size:13px}.wordmark{font-size:22px}.services{grid-template-columns:1fr}}
@media(pointer:coarse){:root{--row:44px}.small-button,.issue-links a,.about summary{min-height:44px}}
@media(forced-colors:active){.dot:before{forced-color-adjust:none}}
`;

// The Worker replaces the comment in the header with the sign-out form.
export const renderPage = monitors => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#081417"><title>Onesa · IT Infrastructure</title><link rel="icon" type="image/svg+xml" href="/favicon.svg"><style>${STYLE}</style></head><body><div class="wrap">
<header class="top"><a class="brand" href="/" aria-label="Onesa UG IT Infrastructure home"><span class="wordmark">onesa<span>UG</span></span><span class="brandarea">IT Infrastructure</span></a><!--sign-out--></header>
<main>
<div class="health">
<div role="status"><h1 id="status-heading" class="dot"><span id="status-summary">Checking services…</span></h1></div>
<div class="status-line"><span id="status-time"></span><button class="small-button" id="refresh-status" type="button">Refresh</button></div>
<div id="status-grid" class="status-grid"></div>
<details id="status-about" class="about"><summary>What is checked</summary><p>Each service’s own health address, once a minute. Sign-in, payments and a customer’s connection are not tested.</p><ul>${monitors.map(coverage).join('')}</ul></details>
</div>
<div class="consoles">${CONSOLES.map(consoleGroup).join('')}</div>
</main></div><script defer src="/dashboard.js"></script></body></html>`;

export const DASHBOARD_JS = String.raw`
const grid = document.querySelector("#status-grid");
const about = document.querySelector("#status-about");
const heading = document.querySelector("#status-heading");
const summary = document.querySelector("#status-summary");
const time = document.querySelector("#status-time");
const button = document.querySelector("#refresh-status");
let busy = false;
let paused = false;
let shown = "";
// After a renewal the reader returns to the same place: the open list at once,
// the scroll position after the first check, whatever its result, and only once.
if (take("infrastructure-open")) about.open = true;
let returnTo = Number(take("infrastructure-scroll"));
const esc = value => String(value).replace(/[&<>"']/g, c =>
  ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"}[c]));

function take(key) {
  try {
    const value = sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    return value;
  } catch { return null; }
}
function say(text, state) {
  // Unchanged text is left alone so a screen reader hears only real changes.
  if (summary.textContent !== text) summary.textContent = text;
  heading.className = "dot " + state;
}
// Unchanged content stays in place, so keyboard and screen reader focus is not lost
// every minute. For the same reason the Refresh button is never disabled.
function show(markup) {
  if (markup !== shown) grid.innerHTML = shown = markup;
}
const outside = url => '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer"';
function link(item, label, url) {
  return outside(url) + ' aria-label="' + esc(label + " for " + item.name) + '">' + esc(label) + '</a>';
}
function issue(item) {
  return '<article class="issue ' + esc(item.state) + '"><h2>' + esc(item.name) + ' <span>' + esc(item.label) +
    '</span></h2><p>' + esc(item.detail) + '</p><div class="issue-links">' + link(item, "Open", item.url) +
    item.links.map(x => link(item, x.label, x.url)).join("") + '</div></article>';
}
function working(item) {
  return '<li>' + outside(item.url) + ' class="dot ok"><span>' + esc(item.name) + '<span class="sr-only">, ' +
    esc(item.label) + ', opens in a new tab</span></span></a></li>';
}
// Access is rechecked every five minutes. While the person's Onesa sign-in lasts,
// a new sign-in returns here without a password, so a page left open renews itself.
function renewSignIn() {
  try {
    sessionStorage.setItem("infrastructure-scroll", String(returnTo || window.scrollY));
    sessionStorage.setItem("infrastructure-open", about.open ? "yes" : "");
    const last = Number(sessionStorage.getItem("infrastructure-renewed")) || 0;
    if (Date.now() - last < 60000) return false;
    sessionStorage.setItem("infrastructure-renewed", String(Date.now()));
  } catch { return false; }
  location.assign("/auth/login");
  return true;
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
  show('<div class="issue-links"><a href="/auth/login">Sign in to see the checks</a></div>');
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
    const having = (...states) => data.services.filter(x => states.includes(x.state));
    const bad = having("bad").length, unknown = having("unknown").length, ok = having("ok");
    show(having("bad", "unknown").map(issue).join("") +
      (ok.length ? '<ul class="services" aria-label="Working services">' + ok.map(working).join("") + '</ul>' : ""));
    // "No problems found" needs a clear answer from every service that can be checked.
    say(bad ? bad + (bad === 1 ? " problem found" : " problems found") + (unknown ? ", " + unknown + " unclear" : "")
      : unknown ? unknown + (unknown === 1 ? " service unclear" : " services unclear") : "No problems found",
      bad ? "bad" : unknown ? "unknown" : "ok");
    time.textContent = (bad + unknown + ok.length) + " services checked at " +
      new Date(data.checkedAt).toLocaleTimeString([], {hour:"2-digit", minute:"2-digit"});
  } catch {
    time.textContent = "";
    say("Status check unavailable", "bad");
    show('<p>Could not load the checks. Try Refresh, or open Cloudflare below.</p>');
  } finally {
    busy = false;
    button.textContent = "Refresh";
    if (returnTo > 0) window.scrollTo({top: returnTo, behavior: "instant"});
    returnTo = 0;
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
