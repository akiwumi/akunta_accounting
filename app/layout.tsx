import type { Metadata, Viewport } from "next";
import { Outfit } from "next/font/google";
import { cookies } from "next/headers";
import { ReactNode } from "react";

import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";

import { AppShellWrapper } from "@/components/layout/AppShellWrapper";
import { CookieConsentBanner } from "@/components/layout/CookieConsentBanner";
import { ServiceWorkerRegistrar } from "@/components/mobile/ServiceWorkerRegistrar";
import { AUTH_COOKIE_NAME } from "@/lib/auth/constants";
import { getRequestLocale } from "@/lib/i18n/locale";
import { buildPageMetadata } from "@/lib/seo";

import "./globals.css";

// Outfit is the one typeface for the Zenvest-style system (docs/design/DESIGN-SYSTEM.md).
const outfit = Outfit({
  subsets: ["latin"],
  variable: "--font-outfit",
  display: "swap"
});

export const metadata: Metadata = {
  ...buildPageMetadata(),
  formatDetection: {
    email: false,
    address: false,
    telephone: false
  },
  applicationName: "Akunta",
  icons: {
    icon: [
      { url: "/icon.png" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }
    ],
    shortcut: "/icon.png",
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }]
  },
  // Home screen app on iOS: full screen, dark status bar text on the white top bar.
  appleWebApp: {
    capable: true,
    title: "Akunta",
    statusBarStyle: "default"
  }
};

// viewportFit "cover" lets the shell draw under the notch and home indicator.
// The safe-area insets in globals.css keep content clear of them.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#dcecf0"
};

// Changes with every deployment, so each build installs a fresh service worker.
const SERVICE_WORKER_VERSION =
  process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) || process.env.VERCEL_DEPLOYMENT_ID || "1";

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getRequestLocale();
  const hasSession = Boolean((await cookies()).get(AUTH_COOKIE_NAME)?.value);

  return (
    <html lang={locale} className={outfit.variable}>
      <body>
        <AppShellWrapper locale={locale} hasSession={hasSession}>
          {children}
        </AppShellWrapper>
        <CookieConsentBanner />
        <ServiceWorkerRegistrar locale={locale} version={SERVICE_WORKER_VERSION} />
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
