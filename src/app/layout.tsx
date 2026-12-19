import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "LoopPay | Yerel Esnaf Ortak Likidite & Harcama Döngüsü",
  description:
    "Kahveci, Sinema ve Restoran gibi tamamlayıcı yerel işletmeleri tek bir akıllı kontrat havuzunda birleştiren bumerang ödeme ve sadakat protokolü.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="tr" className="dark">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased selection:bg-[#836EF9]/40 selection:text-white`}
      >
        {children}
      </body>
    </html>
  );
}
