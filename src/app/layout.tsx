import type { Metadata, Viewport } from "next";
import "@fontsource/cairo/400.css";
import "@fontsource/cairo/500.css";
import "@fontsource/cairo/600.css";
import "@fontsource/cairo/700.css";
import "./globals.css";
import { InstallBanner } from "@/components/install-banner";
import { ServiceWorkerRegister } from "@/components/service-worker-register";
import { ZoomGuard } from "@/components/zoom-guard";
import { OfflineNavGuard } from "@/components/layout/offline-nav-guard";

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL ??
      (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000")
  ),
  title: {
    default: "FatoraPro",
    template: "%s | FatoraPro"
  },
  description:
    "مساعد محاسبي ومالي ذكي للمشاريع الصغيرة — يعمل مع الإنترنت وبدونه، ويحوّل عملياتك اليومية إلى تقارير مالية واضحة.",
  manifest: "/manifest.webmanifest",
  applicationName: "FatoraPro",
  other: {
    "mobile-web-app-capable": "yes"
  },
  icons: {
    icon: [
      { url: "/icons/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" }
    ],
    apple: [{ url: "/icons/favicon-180.png" }]
  },
  appleWebApp: {
    capable: true,
    title: "FatoraPro",
    statusBarStyle: "default"
  },
  openGraph: {
    type: "website",
    locale: "ar",
    siteName: "FatoraPro",
    title: "FatoraPro — محاسبة مشروعك كاملة من هاتفك",
    description:
      "FatoraPro مساعد محاسبي ذكي للمشاريع الصغيرة: سجّل مبيعاتك بالباركود، تابع ديون عملائك وكشوف حساباتهم، تحكّم في المصروفات والصندوق، وشاهد أرباحك وتقاريرك لحظة بلحظة — كل عملية تُقيَّد محاسبياً بقيد مزدوج متوازن تلقائياً، ويعمل التطبيق حتى دون إنترنت.",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "FatoraPro — نظام محاسبة ونقاط بيع للمشاريع الصغيرة"
      }
    ]
  },
  twitter: {
    card: "summary_large_image",
    title: "FatoraPro — محاسبة مشروعك كاملة من هاتفك",
    description:
      "FatoraPro مساعد محاسبي ذكي للمشاريع الصغيرة: مبيعات بالباركود، ديون وكشوف حسابات، مصروفات وصندوق، أرباح وتقارير لحظية — بقيد مزدوج تلقائي ويعمل دون إنترنت.",
    images: ["/og-image.png"]
  }
};

export const viewport: Viewport = {
  themeColor: "#16A34A",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover"
};

export default function RootLayout({
  children
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ar" dir="rtl" suppressHydrationWarning>
      <body className="font-sans min-h-screen flex flex-col">
        <ZoomGuard />
        <OfflineNavGuard />
        {children}
        <InstallBanner />
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
