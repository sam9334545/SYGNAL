import type { Metadata } from "next";
import { Geist, Instrument_Serif } from "next/font/google";
import SygnalGuardian from "@/components/guardian/SygnalGuardian";
import "./globals.css";

const sans = Geist({ variable: "--font-sans", subsets: ["latin"] });
const display = Instrument_Serif({ variable: "--font-display", subsets: ["latin"], weight: "400" });

export const metadata: Metadata = {
  title: "SYGNAL: early warning for stopped traffic in fog",
  description: "A fog-crash early-warning system that warns approaching drivers behind stopped traffic without an app. Simulated demo.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${display.variable}`}>
      <body>
        {children}
        <SygnalGuardian />
      </body>
    </html>
  );
}
