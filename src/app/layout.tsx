import type { Viewport } from "next";
import { Caveat, Geist, Geist_Mono, Gochi_Hand } from "next/font/google";
import { SiteAnalytics } from "@/components/site-analytics";
import { rootMetadata } from "@/lib/metadata";
import { CookieConsent } from "@/components/cookie-consent";
import { VisitTags } from "@/components/visit-tags";
import "@/ds/styles/base.css";
import "@/ds/styles/warm.css";
import "@/ds/styles/support.css";

const kid = Gochi_Hand({ weight: "400", subsets: ["latin"], variable: "--font-kid", display: "swap", preload: false });
const pen = Caveat({ weight: "600", subsets: ["latin"], variable: "--font-pen", display: "swap", preload: false });

const geist = Geist({ subsets: ["latin"], variable: "--font-geist", display: "swap" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", display: "swap", preload: false });

export const metadata = rootMetadata;

export const viewport: Viewport = { themeColor: "#ffffff" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en-CA" suppressHydrationWarning className={`${kid.variable} ${pen.variable} ${geist.variable} ${geistMono.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: "document.documentElement.classList.add('js')" }} />
      </head>
      <body>
        <CookieConsent />
        <VisitTags />
        {children}
        <SiteAnalytics />
      </body>
    </html>
  );
}
