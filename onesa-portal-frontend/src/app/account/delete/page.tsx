import { AccountDeletion } from "@/features/account/deletion";
import { identityDeletionUrl } from "@/lib/identity-administration";
import { redirect } from "next/navigation";

export const metadata = {
  title: "Request account deletion",
  robots: { index: false },
};
export default function DeletionPage() {
  const destination = identityDeletionUrl();
  // Apps and store listings link here; deletion itself happens in Onesa Account.
  if (destination) redirect(destination);
  return <AccountDeletion />;
}
