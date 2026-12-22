import { internalDocumentsOrigin } from "@/config/internal-documents";
import { redirect } from "next/navigation";
import { AccountBrand } from "@/features/account/account-brand";
import styles from "@/features/account/account.module.css";

export const metadata = { title: "Internal Documents", robots: { index: false, follow: false } };

const internalDocuments = "https://docs.internal.onesa.eu/";

export default function Engineering() {
  if (internalDocumentsOrigin) redirect(internalDocumentsOrigin + "/");
  // Engineering Docs moved to Onesa Internal Documents; keep a way forward for old links.
  return <main className={styles.shell}>
    <AccountBrand badge="INTRANET" href="/intranet" label="Onesa Intranet"/>
    <section className={styles.card}>
      <h1>Internal Documents</h1>
      <p className={styles.muted}>Engineering, HR and other internal collections are now in Onesa Internal Documents. Access still requires an approved Onesa account.</p>
      <p><a className={`button ${styles.action}`} href={internalDocuments}>Open Internal Documents</a></p>
      <nav className={styles.support} aria-label="Intranet"><a href="/account">Open your Onesa account</a></nav>
    </section>
  </main>;
}
