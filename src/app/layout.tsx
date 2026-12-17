import type { Metadata, Viewport } from "next";
import { SiteFooter, SiteHeader } from "@/components/brand";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Imment Calendario", template: "%s · Imment" },
  description: "Prenota un appuntamento con il team Imment.",
  // Strumento interno: niente indicizzazione dei motori di ricerca.
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0e2d54",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="it" data-theme={process.env.NEXT_PUBLIC_THEME ?? "calendly"} className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        <SiteHeader />
        {children}
        <SiteFooter />
      </body>
    </html>
  );
}
