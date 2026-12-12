import type { ReactNode } from "react";
import styles from "./account.module.css";

/** One brand header for every Onesa account page; page controls sit beside it. */
export function AccountBrand({ children }: { children?: ReactNode }) {
  return <header className={styles.header}>
    <a className={styles.brand} href="/account" aria-label="Onesa account">onesa<span>ACCOUNT</span></a>
    {children}
  </header>;
}
