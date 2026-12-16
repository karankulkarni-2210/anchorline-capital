import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans } from "next/font/google";
import "./tokens.css";

// next/font downloads IBM Plex Sans (OFL) at build time and self-hosts it; no runtime call to Google.
const plex = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-sans", display: "swap" });

export const metadata: Metadata = { title: "Anchorline Capital · Paper portfolio", description: "Read-only ledger of the Anchorline Capital US equity paper pilot: trades, evidence, fills, rules and costs.", robots: { index: false, follow: false } };
export const viewport: Viewport = { themeColor: "#121110" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en" className={plex.variable}><body>{children}</body></html>;
}
