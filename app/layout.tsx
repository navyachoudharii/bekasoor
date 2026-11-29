import type { Metadata, Viewport } from "next";
import { Mukta, Noto_Serif_Devanagari } from "next/font/google";
import "./globals.css";

const sans = Mukta({
  weight: ["400", "500", "600", "700", "800"],
  subsets: ["devanagari", "latin"],
  variable: "--font-sans",
  display: "swap",
});

const serif = Noto_Serif_Devanagari({
  weight: ["600", "700", "800"],
  subsets: ["devanagari", "latin"],
  variable: "--font-serif",
  display: "swap",
});

export const metadata: Metadata = {
  title: "बेकसूर · Bekasoor: help for shopkeepers with frozen bank accounts",
  description: "Account frozen over one bad UPI payment? Tell us by voice in Hindi and get the letters for your bank and the cyber cell.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0f2a52" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="hi" className={`${sans.variable} ${serif.variable}`}>
      <body>{children}</body>
    </html>
  );
}
