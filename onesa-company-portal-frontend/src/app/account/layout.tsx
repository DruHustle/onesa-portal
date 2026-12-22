import type { Metadata } from "next";
import "@/styles/onesa-portal-base.css";
export const metadata: Metadata = { title: { absolute: "Onesa Account", template: "%s | Onesa Account" }, robots: { index: false, follow: false }, referrer: "no-referrer" };
export default function Layout({ children }: { children: React.ReactNode }) { return <html data-onesa-product="company" lang="en"><head><meta name="color-scheme" content="light dark" /></head><body>{children}</body></html>; }
