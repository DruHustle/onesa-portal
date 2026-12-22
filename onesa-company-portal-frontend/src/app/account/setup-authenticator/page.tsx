import { AuthenticatorSetup } from "@/features/access/authenticator-setup";
export const metadata = { title: "Set up authenticator" };
export default function Setup() { return <AuthenticatorSetup sharedAccount />; }
