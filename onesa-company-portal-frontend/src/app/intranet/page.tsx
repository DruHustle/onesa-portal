import { headers } from "next/headers";
import { applicationOrigin } from "@/lib/domains";
import { OnesaWordmark } from "@/components/onesa-wordmark";
import { internalDocumentsOrigin } from "@/config/internal-documents";
import { identityAdministrationUrl } from "@/lib/identity-administration";

// Simple line icons drawn for this page; decorative, so hidden from assistive technology.
const iconProps = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.75, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true, focusable: false } as const;
function PortalIcon() {
  return <svg {...iconProps}><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M3 9h18M9 9v11" /></svg>;
}
function DocumentsIcon() {
  return <svg {...iconProps}><path d="M8 3h7l4 4v11a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" /><path d="M15 3v4h4M9.5 12h6M9.5 15.5h4" /></svg>;
}

export default async function Intranet() {
  const origin = applicationOrigin((await headers()).get("host"), "");
  const production = origin === "https://portal.onesa.eu";
  // A configured Internal Documents origin or Identity UI wins; production keeps its known destinations.
  const documentsUrl = internalDocumentsOrigin ? internalDocumentsOrigin + "/" : production ? "https://docs.internal.onesa.eu/" : null;
  const identityAdmin = identityAdministrationUrl();
  const accessUrl = identityAdmin ? new URL("/account#access-intranet", identityAdmin).href
    : production ? "https://account.onesa.eu/account#access-intranet" : null;

  return <div className="admin-shell">
    <header className="admin-header">
      <OnesaWordmark href="/en" />
    </header>
    <main className="admin-main intranet-main">
      <h1>Onesa Intranet</h1>
      <p className="intranet-tagline">Where the team gets things done.</p>
      <div className="admin-grid intranet-cards">
        <section className="admin-card intranet-card" aria-labelledby="portal-title">
          <span className="intranet-icon"><PortalIcon /></span>
          <h2 id="portal-title">Company Portal</h2>
          <p>Run the website, people and requests.</p>
          <a className="button" href="/admin">Open Company Portal</a>
          <p><a className="text-link" href="/intranet/company-portal">Explore Company Portal</a></p>
        </section>
        <section className="admin-card intranet-card" aria-labelledby="documents-title">
          <span className="intranet-icon"><DocumentsIcon /></span>
          <h2 id="documents-title">Internal Documents</h2>
          <p>Every document, every revision.</p>
          {documentsUrl
            ? <a className="button" href={documentsUrl}>Open Internal Documents</a>
            : <p role="status">Internal Documents is unavailable in this environment.</p>}
        </section>
      </div>
      {accessUrl && <a className="text-link" href={accessUrl}>Request or review intranet access</a>}
    </main>
  </div>;
}
