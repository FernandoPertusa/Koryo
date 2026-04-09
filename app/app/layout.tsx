import type { Metadata } from "next";
import { Sora } from "next/font/google";
import "./globals.css";
import Sidebar from "./components/Sidebar";

const sora = Sora({
  variable: "--font-sora",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Koryo",
  description: "Employee Experience nativo en Slack",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${sora.variable} antialiased`}
        style={{ display: 'flex', height: '100vh', margin: 0, fontFamily: 'var(--font-sora)', overflow: 'hidden' }}
      >
        <Sidebar />
        <main id="main-content" style={{ flex: 1, overflowY: 'auto', height: '100%' }}>
 
          {children}
        </main>
      </body>
    </html>
  );
}