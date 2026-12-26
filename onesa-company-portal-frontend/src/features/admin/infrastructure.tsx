const itInfrastructureUrl = "https://it-infrastructure.onesa.eu";

/** Service health is checked in one place, the IT Infrastructure page. The Portal only links to it. */
export function Infrastructure() {
  return (
    <section className="admin-card" aria-label="IT Infrastructure">
      <p>
        See whether the Onesa products are working, and open the server, network, hosting and
        monitoring consoles.
      </p>
      <p>The page is for owners and administrators. You may need to sign in with your Onesa account.</p>
      <a className="button" href={itInfrastructureUrl} target="_blank" rel="noopener noreferrer">
        Open IT Infrastructure <span aria-hidden="true">↗</span>
        <span className="admin-visually-hidden">, opens in a new tab</span>
      </a>
    </section>
  );
}
