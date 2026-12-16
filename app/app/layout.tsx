import type { Metadata } from "next";
import { Sora } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "./context/AuthContext";
import AuthShell from "./components/AuthShell";
import Analytics from "./components/Analytics";

const sora = Sora({
  variable: "--font-sora",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Koryo",
  description: "Employee pulse surveys by Slack or email. Open source and self-hosted.",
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
        style={{ margin: 0, fontFamily: 'var(--font-sora)' }}
      >
        <AuthProvider>
          <AuthShell>{children}</AuthShell>
        </AuthProvider>
        <Analytics />
      </body>
    </html>
  );
}
