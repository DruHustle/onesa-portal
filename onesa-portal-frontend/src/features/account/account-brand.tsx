import type { ReactNode } from "react";
import styles from "./account.module.css";

/**
 * One brand header for the account, authenticator, intranet and staff sign-in
 * pages. The badge names the area; page controls sit beside it.
 */
export function AccountBrand({ badge = "ACCOUNT", href = "/account", label = "Onesa account", children }: {
  badge?: string; href?: string; label?: string; children?: ReactNode;
}) {
  return <header className={styles.header}>
    <a className={styles.brand} href={href} aria-label={label}>onesa<span>{badge}</span></a>
    {children}
  </header>;
}
