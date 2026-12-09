import type { FastifyReply } from "fastify";

/**
 * Browser-facing outcomes of the managed Portal OIDC callback. The callback is
 * only ever reached by a top-level browser navigation from the identity
 * provider, so its failures are rendered as a readable page instead of the API
 * error JSON. Status codes are unchanged.
 */
export type SignInOutcome = "access" | "expired" | "retry" | "verification";

const outcomes: Record<
  SignInOutcome,
  { status: number; title: string; body: string; action?: string }
> = {
  access: {
    status: 403,
    title: "Company Portal access required",
    body: "You signed in with Onesa, but this account does not have an approved Company Portal role with a recent authenticator check. Request Company Portal access from your Onesa account; the Portal owner reviews each request.",
  },
  expired: {
    status: 403,
    title: "This sign-in has expired",
    body: "A sign-in attempt can be completed once, within 10 minutes, in the browser that started it. Start again from the Company Portal.",
    action: "Start sign-in again",
  },
  retry: {
    status: 503,
    title: "Sign-in could not finish",
    body: "Onesa sign-in is temporarily unavailable. Your Portal data is unchanged.",
    action: "Retry sign-in to continue in Company Portal",
  },
  verification: {
    status: 403,
    title: "Verification did not complete",
    body: "The verification expired or does not match the action. Close this window, return to your original Portal window and start the action again.",
  },
};

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );

export function signInPage(outcome: SignInOutcome, actionHref?: string) {
  const page = outcomes[outcome];
  const action =
    page.action && actionHref
      ? `<a class="primary" href="${escapeHtml(actionHref)}">${escapeHtml(page.action)}</a>`
      : "";
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="noindex, nofollow">' +
    `<title>${escapeHtml(page.title)} | Onesa Company Portal</title><style>` +
    ":root{color-scheme:light dark;font:16px/1.55 system-ui,sans-serif}" +
    "body{margin:0;color:#172b4d;background:#f5f8f7}" +
    "main{box-sizing:border-box;max-width:36rem;margin:clamp(1.5rem,8vh,5rem) auto;padding:clamp(1.25rem,5vw,2.5rem);background:#fff;border:1px solid #d9e6e1;border-radius:12px}" +
    "h1{color:#102b29;font-size:clamp(1.6rem,4vw,2.1rem);line-height:1.2;margin:0 0 1rem}" +
    "p{margin:0 0 1.25rem}nav{display:flex;flex-wrap:wrap;gap:.75rem 1.25rem;align-items:center}" +
    "a{color:#0b725e;text-underline-offset:3px}" +
    ".primary{display:inline-flex;align-items:center;min-height:44px;padding:0 1rem;border-radius:8px;background:#0b725e;color:#fff;text-decoration:none;font-weight:600}" +
    "a:focus-visible{outline:3px solid #00a784;outline-offset:3px}" +
    "@media (prefers-color-scheme:dark){body{color:#e3efed;background:#111d1b}main{background:#1a2927;border-color:#39524e}h1{color:#eef9f6}a{color:#8ee2cc}.primary{background:#8ee2cc;color:#102b29}}" +
    "@media (forced-colors:active){.primary{border:1px solid ButtonText}}" +
    `</style></head><body><main><p>Onesa Company Portal</p><h1>${escapeHtml(page.title)}</h1>` +
    `<p>${escapeHtml(page.body)}</p><nav aria-label="Next steps">${action}` +
    '<a href="/account">Open your Onesa account</a></nav></main></body></html>'
  );
}

export function sendSignInPage(
  reply: FastifyReply,
  outcome: SignInOutcome,
  actionHref?: string,
) {
  return reply
    .code(outcomes[outcome].status)
    .header("cache-control", "no-store")
    .header("referrer-policy", "no-referrer")
    .type("text/html; charset=utf-8")
    .send(signInPage(outcome, actionHref));
}
