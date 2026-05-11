import "./globals.css";
import type { ReactNode } from "react";

export const metadata = {
  title: "Triage Agent",
  description: "SOC triage analyst console",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="min-h-screen">
          <header className="border-b border-border bg-panel px-6 py-3 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="font-semibold tracking-tight">Triage Agent</span>
              <span className="text-xs text-muted">SOC console</span>
            </div>
            <nav className="flex items-center gap-4 text-sm">
              <a href="/" className="hover:text-white">Queue</a>
              <a href="/eval" className="hover:text-white">Eval</a>
            </nav>
          </header>
          <main className="px-6 py-6 max-w-[1400px] mx-auto">{children}</main>
        </div>
      </body>
    </html>
  );
}
