import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const jetbrains = JetBrains_Mono({
  variable: "--font-jetbrains",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "LoopPay — Yerel Esnaf Ortak Likidite & POS Protokolü",
  description:
    "Monad üzerinde tamamlayıcı işletmeleri ortak likidite ve Jackpot havuzunda birleştiren POS ödeme protokolü.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="tr" className="dark">
      <body
        className={`${inter.variable} ${jetbrains.variable} antialiased selection:bg-[#5266eb]/35 selection:text-[#ffffff]`}
      >
        {children}
      </body>
    </html>
  );
}
