import type { Metadata } from "next";
import { Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const jakarta = Plus_Jakarta_Sans({
  variable: "--font-jakarta",
  subsets: ["latin"],
});

const jetbrains = JetBrains_Mono({
  variable: "--font-jetbrains",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "LoopPay | AI Destekli Yerel Esnaf Likidite & POS Ağı",
  description:
    "Kahveci, Sinema ve Restoran gibi tamamlayıcı işletmeleri Monad üzerinde tek bir ortak likidite havuzunda birleştiren akıllı POS ve bumerang ödeme protokolü.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="tr">
      <body
        className={`${jakarta.variable} ${jetbrains.variable} antialiased selection:bg-[#6E56CF]/20 selection:text-[#0b0f19]`}
      >
        {children}
      </body>
    </html>
  );
}
