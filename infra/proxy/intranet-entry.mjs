const landing = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>Onesa Intranet</title>
  <style>
    :root { color-scheme: light dark; font: 16px/1.55 system-ui, sans-serif; }
    body { margin: 0; color: #172b4d; background: #f5f8f7; }
    main { max-width: 66rem; margin: auto; padding: clamp(1.25rem, 5vw, 4rem); }
    h1 { color: #102b29; font-size: clamp(2rem, 5vw, 3.5rem); line-height: 1.1; margin: 0 0 .5rem; }
    .tagline { margin: 0 0 2rem; color: #46605b; font-size: 1.25rem; line-height: 1.4; }
    h2 { font-size: 1.25rem; margin: 0; }
    .areas { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr)); gap: 1rem; margin: 0 0 1.25rem; }
    section { display: flex; flex-direction: column; align-items: flex-start; gap: .75rem; padding: 1.4rem; background: #fff; border: 1px solid #d9e6e1; border-radius: 12px; }
    section p { margin: 0; }
    .icon { display: inline-grid; place-items: center; width: 3rem; height: 3rem; border-radius: 10px; background: #e1f1ec; color: #0b725e; }
    .icon svg { width: 1.5rem; height: 1.5rem; }
    a { color: #0b725e; text-underline-offset: 3px; }
    .open { display: inline-flex; align-items: center; min-height: 44px; margin-top: auto; padding: 0 .95rem; border-radius: 8px; background: #0b725e; color: #fff; text-decoration: none; }
    a:focus-visible { outline: 3px solid #00a784; outline-offset: 3px; }
    @media (prefers-color-scheme: dark) {
      body { color: #e3efed; background: #111d1b; }
      h1 { color: #eef9f6; }
      .tagline { color: #b5cbc6; }
      section { background: #1a2927; border-color: #39524e; }
      .icon { background: #24403b; color: #8ee2cc; }
      a { color: #8ee2cc; }
      .open { background: #8ee2cc; color: #102b29; }
    }
    @media (forced-colors: active) {
      .icon { border: 1px solid CanvasText; color: CanvasText; }
    }
  </style>
</head>
<body>
  <main>
    <h1>Onesa Intranet</h1>
    <p class="tagline">Where the team gets things done.</p>
    <div class="areas">
      <section aria-labelledby="portal-title">
        <span class="icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 9h18M9 9v11"/></svg></span>
        <h2 id="portal-title">Company Portal</h2>
        <p>Run the website, people and requests.</p>
        <a class="open" href="/admin">Open Portal Admin</a>
      </section>
      <section aria-labelledby="documents-title">
        <span class="icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M8 3h7l4 4v11a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M15 3v4h4M9.5 12h6M9.5 15.5h4"/></svg></span>
        <h2 id="documents-title">Internal Documents</h2>
        <p>Every document, every revision.</p>
        <a class="open" href="https://docs.internal.onesa.eu/">Open Internal Documents</a>
      </section>
    </div>
    <a href="https://account.onesa.eu/account#product-access">Request or review Intranet access</a>
  </main>
</body>
</html>`;

const responseHeaders = {
  "cache-control": "no-store",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  "content-type": "text/html; charset=utf-8",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex, nofollow",
};

export default {
  fetch(request) {
    const url = new URL(request.url);
    const isRead = request.method === "GET" || request.method === "HEAD";
    const isLanding = url.pathname === "/intranet" || url.pathname === "/intranet/";

    if (!isRead) return fetch(request);
    if (url.hostname === "onesa.eu" && isLanding) {
      return Response.redirect("https://portal.onesa.eu/intranet" + url.search, 307);
    }
    if (url.hostname !== "portal.onesa.eu") return fetch(request);
    if (url.pathname === "/") return Response.redirect("https://portal.onesa.eu/intranet" + url.search, 307);
    if (!isLanding) return fetch(request);
    return new Response(request.method === "HEAD" ? null : landing, { headers: responseHeaders });
  },
};
