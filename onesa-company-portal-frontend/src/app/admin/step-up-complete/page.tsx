import { AccountBrand } from "@/features/account/account-brand";
import styles from "@/features/account/account.module.css";
import { OperationVerified } from "./verified";

export const metadata = { title: { absolute: "Verification complete | Onesa Company Portal" } };

export default function StepUpComplete() {
  return <main className={styles.shell}>
    <OperationVerified />
    <AccountBrand badge="PORTAL" href="/en" label="Onesa Company Portal" />
    <section className={styles.card} aria-labelledby="verified-title">
      <h1 id="verified-title">Verification complete</h1>
      <p>Return to your original Portal window to finish submitting the change.</p>
    </section>
  </main>;
}
